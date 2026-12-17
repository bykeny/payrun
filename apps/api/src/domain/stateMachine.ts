export const PAYROLL_RUN_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "paid",
] as const;

export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number];

export const USER_ROLES = ["admin", "ops", "client_approver"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const TRANSITION_ACTIONS = [
  "submit",
  "approve",
  "reject",
  "reopen",
  "pay",
] as const;

export type TransitionAction = (typeof TRANSITION_ACTIONS)[number];

export interface TransitionRule {
  from: PayrollRunStatus;
  to: PayrollRunStatus;
  allowedRoles: readonly UserRole[];
}

export const TRANSITION_RULES: Readonly<
  Record<TransitionAction, TransitionRule>
> = {
  submit: {
    from: "draft",
    to: "submitted",
    allowedRoles: ["ops"],
  },
  approve: {
    from: "submitted",
    to: "approved",
    allowedRoles: ["client_approver"],
  },
  reject: {
    from: "submitted",
    to: "rejected",
    allowedRoles: ["client_approver"],
  },
  reopen: {
    from: "rejected",
    to: "draft",
    allowedRoles: ["ops"],
  },
  pay: {
    from: "approved",
    to: "paid",
    allowedRoles: ["ops", "admin"],
  },
};

export interface TransitionInput {
  action: TransitionAction;
  actor: {
    id: string;
    role: UserRole;
    clientId: string | null;
  };
  run: {
    status: PayrollRunStatus;
    clientId: string;
    approvedBy: string | null;
    lineCount?: number;
  };
  comment?: string | null;
}

export type TransitionErrorCode =
  | "FORBIDDEN_ROLE"
  | "FORBIDDEN_CLIENT"
  | "INVALID_TRANSITION"
  | "APPROVER_CANNOT_PAY"
  | "EMPTY_RUN"
  | "COMMENT_REQUIRED";

export type TransitionResult =
  | {
      ok: true;
      nextStatus: PayrollRunStatus;
    }
  | {
      ok: false;
      statusCode: 400 | 403 | 409;
      code: TransitionErrorCode;
      message: string;
    };

export function evaluateTransition(input: TransitionInput): TransitionResult {
  const { action, actor, run, comment } = input;
  const rule = TRANSITION_RULES[action];

  if (!rule.allowedRoles.includes(actor.role)) {
    return {
      ok: false,
      statusCode: 403,
      code: "FORBIDDEN_ROLE",
      message: `Role "${actor.role}" is not allowed to perform "${action}".`,
    };
  }

  if (actor.role === "client_approver" && actor.clientId !== run.clientId) {
    return {
      ok: false,
      statusCode: 403,
      code: "FORBIDDEN_CLIENT",
      message: "Client approver cannot act on another client's payroll run.",
    };
  }

  if (run.status !== rule.from) {
    return {
      ok: false,
      statusCode: 409,
      code: "INVALID_TRANSITION",
      message: `Cannot "${action}" a payroll run in "${run.status}" status; expected "${rule.from}".`,
    };
  }

  if (
    action === "pay" &&
    run.approvedBy !== null &&
    run.approvedBy === actor.id
  ) {
    return {
      ok: false,
      statusCode: 403,
      code: "APPROVER_CANNOT_PAY",
      message:
        "Separation of duties: the user who approved a payroll run cannot mark it paid.",
    };
  }

  if (
    action === "submit" &&
    run.lineCount !== undefined &&
    run.lineCount < 1
  ) {
    return {
      ok: false,
      statusCode: 400,
      code: "EMPTY_RUN",
      message: "Cannot submit a payroll run with zero employee lines.",
    };
  }

  if (action === "reject" && (!comment || comment.trim().length === 0)) {
    return {
      ok: false,
      statusCode: 400,
      code: "COMMENT_REQUIRED",
      message: "A non-empty comment is required when rejecting a payroll run.",
    };
  }

  return {
    ok: true,
    nextStatus: rule.to,
  };
}

export function canEditLines(
  status: PayrollRunStatus,
  role: UserRole,
): boolean {
  return status === "draft" && role === "ops";
}
