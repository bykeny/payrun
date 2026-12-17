import { describe, expect, it } from "vitest";
import {
  canEditLines,
  evaluateTransition,
  PAYROLL_RUN_STATUSES,
  TRANSITION_ACTIONS,
  TRANSITION_RULES,
  USER_ROLES,
  type PayrollRunStatus,
  type TransitionAction,
  type UserRole,
} from "./stateMachine";

const CLIENT_A = "client-a";
const CLIENT_B = "client-b";

function makeActor(role: UserRole, id = `${role}-1`, clientId: string | null = null) {
  return {
    id,
    role,
    clientId: role === "client_approver" ? (clientId ?? CLIENT_A) : null,
  };
}

describe("evaluateTransition", () => {
  describe("allowed transitions", () => {
    it("allows ops to submit a draft run with at least one line", () => {
      const result = evaluateTransition({
        action: "submit",
        actor: makeActor("ops"),
        run: {
          status: "draft",
          clientId: CLIENT_A,
          approvedBy: null,
          lineCount: 3,
        },
      });

      expect(result).toEqual({ ok: true, nextStatus: "submitted" });
    });

    it("allows matching client_approver to approve a submitted run with or without comment", () => {
      const withoutComment = evaluateTransition({
        action: "approve",
        actor: makeActor("client_approver", "approver-a", CLIENT_A),
        run: { status: "submitted", clientId: CLIENT_A, approvedBy: null },
      });
      const withComment = evaluateTransition({
        action: "approve",
        actor: makeActor("client_approver", "approver-a", CLIENT_A),
        run: { status: "submitted", clientId: CLIENT_A, approvedBy: null },
        comment: "Looks good",
      });

      expect(withoutComment).toEqual({ ok: true, nextStatus: "approved" });
      expect(withComment).toEqual({ ok: true, nextStatus: "approved" });
    });

    it("allows matching client_approver to reject a submitted run with a non-empty comment", () => {
      const result = evaluateTransition({
        action: "reject",
        actor: makeActor("client_approver", "approver-a", CLIENT_A),
        run: { status: "submitted", clientId: CLIENT_A, approvedBy: null },
        comment: "Fix Markus bonus amount",
      });

      expect(result).toEqual({ ok: true, nextStatus: "rejected" });
    });

    it("allows ops to reopen a rejected run back to draft", () => {
      const result = evaluateTransition({
        action: "reopen",
        actor: makeActor("ops"),
        run: { status: "rejected", clientId: CLIENT_A, approvedBy: null },
      });

      expect(result).toEqual({ ok: true, nextStatus: "draft" });
    });

    it("allows ops or admin (when not the approver) to mark an approved run as paid", () => {
      const opsResult = evaluateTransition({
        action: "pay",
        actor: makeActor("ops", "ops-1"),
        run: {
          status: "approved",
          clientId: CLIENT_A,
          approvedBy: "approver-a",
        },
      });
      const adminResult = evaluateTransition({
        action: "pay",
        actor: makeActor("admin", "admin-1"),
        run: {
          status: "approved",
          clientId: CLIENT_A,
          approvedBy: "approver-a",
        },
      });

      expect(opsResult).toEqual({ ok: true, nextStatus: "paid" });
      expect(adminResult).toEqual({ ok: true, nextStatus: "paid" });
    });
  });

  describe("forbidden state transitions (409 Conflict)", () => {
    const forbiddenCases: Array<{
      status: PayrollRunStatus;
      action: TransitionAction;
    }> = [];

    for (const status of PAYROLL_RUN_STATUSES) {
      for (const action of TRANSITION_ACTIONS) {
        if (TRANSITION_RULES[action].from !== status) {
          forbiddenCases.push({ status, action });
        }
      }
    }

    it.each(forbiddenCases)(
      "rejects $action when status is $status with 409 INVALID_TRANSITION",
      ({ status, action }) => {
        const allowedRole = TRANSITION_RULES[action].allowedRoles[0]!;
        const result = evaluateTransition({
          action,
          actor: makeActor(allowedRole, `${allowedRole}-1`, CLIENT_A),
          run: {
            status,
            clientId: CLIENT_A,
            approvedBy: "someone-else",
            lineCount: 2,
          },
          comment: "Reason",
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.statusCode).toBe(409);
          expect(result.code).toBe("INVALID_TRANSITION");
        }
      },
    );
  });

  describe("role and client-scope checks (403 Forbidden)", () => {
    const roleCases: Array<{
      action: TransitionAction;
      role: UserRole;
    }> = [];

    for (const action of TRANSITION_ACTIONS) {
      for (const role of USER_ROLES) {
        if (!TRANSITION_RULES[action].allowedRoles.includes(role)) {
          roleCases.push({ action, role });
        }
      }
    }

    it.each(roleCases)(
      "rejects role $role attempting $action with 403 FORBIDDEN_ROLE",
      ({ action, role }) => {
        const result = evaluateTransition({
          action,
          actor: makeActor(role, `${role}-1`, CLIENT_A),
          run: {
            status: TRANSITION_RULES[action].from,
            clientId: CLIENT_A,
            approvedBy: "someone-else",
            lineCount: 1,
          },
          comment: "Valid comment",
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.statusCode).toBe(403);
          expect(result.code).toBe("FORBIDDEN_ROLE");
        }
      },
    );

    it("rejects client_approver acting on a different client's run with 403 FORBIDDEN_CLIENT", () => {
      for (const action of ["approve", "reject"] as const) {
        const result = evaluateTransition({
          action,
          actor: makeActor("client_approver", "approver-b", CLIENT_B),
          run: { status: "submitted", clientId: CLIENT_A, approvedBy: null },
          comment: "Cross-client attempt",
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.statusCode).toBe(403);
          expect(result.code).toBe("FORBIDDEN_CLIENT");
        }
      }
    });
  });

  describe("separation of duties (approver cannot mark paid)", () => {
    it("rejects pay when actor.id equals run.approvedBy for ops or admin", () => {
      for (const role of ["ops", "admin"] as const) {
        const result = evaluateTransition({
          action: "pay",
          actor: makeActor(role, "same-user-id"),
          run: {
            status: "approved",
            clientId: CLIENT_A,
            approvedBy: "same-user-id",
          },
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.statusCode).toBe(403);
          expect(result.code).toBe("APPROVER_CANNOT_PAY");
        }
      }
    });
  });

  describe("preconditions (400 Bad Request)", () => {
    it("rejects submit when lineCount is 0", () => {
      const result = evaluateTransition({
        action: "submit",
        actor: makeActor("ops"),
        run: {
          status: "draft",
          clientId: CLIENT_A,
          approvedBy: null,
          lineCount: 0,
        },
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.statusCode).toBe(400);
        expect(result.code).toBe("EMPTY_RUN");
      }
    });

    it("rejects reject when comment is missing or whitespace-only", () => {
      for (const comment of [undefined, null, "", "   \t\n "]) {
        const result = evaluateTransition({
          action: "reject",
          actor: makeActor("client_approver", "approver-a", CLIENT_A),
          run: { status: "submitted", clientId: CLIENT_A, approvedBy: null },
          comment,
        });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.statusCode).toBe(400);
          expect(result.code).toBe("COMMENT_REQUIRED");
        }
      }
    });
  });
});

describe("canEditLines", () => {
  it("returns true only for ops on a draft run", () => {
    for (const status of PAYROLL_RUN_STATUSES) {
      for (const role of USER_ROLES) {
        expect(canEditLines(status, role)).toBe(
          status === "draft" && role === "ops",
        );
      }
    }
  });
});
