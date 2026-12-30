import { ZodError } from "zod";

export class AppError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
  }
}
export const unauthorized = (m = "You need to sign in") => new AppError(m, 401, "unauthorized");
export const forbidden = (m = "You don't have permission to do that") => new AppError(m, 403, "forbidden");
export const notFound = (m = "Not found") => new AppError(m, 404, "not_found");
export const conflict = (m: string) => new AppError(m, 409, "conflict");
export const invalid = (m: string, fieldErrors?: Record<string, string[]>) => new AppError(m, 422, "validation_error", fieldErrors);

/** Map PostgreSQL constraint errors to readable messages instead of leaking SQL. */
export function fromDbError(e: unknown): AppError | null {
  const err = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const code = err?.code ?? err?.cause?.code;
  const constraint = err?.constraint ?? err?.cause?.constraint ?? "";
  if (code === "23505") {
    if (constraint.includes("assets_org_code")) return conflict("That asset code already exists");
    if (constraint.includes("users_user_code")) return conflict("That User ID is already taken");
    if (constraint.includes("users_employee_id")) return conflict("That employee ID is already assigned to another user");
    if (constraint.includes("users_email")) return conflict("That email is already assigned to another user");
    if (constraint.includes("sibling_code")) return conflict("A location with that code already exists under the same parent");
    if (constraint.includes("categories_org_code")) return conflict("That category code already exists");
    if (constraint.includes("disciplines_org_code")) return conflict("That discipline code already exists");
    if (constraint.includes("spare_parts_code_store")) return conflict("That part number is already in this store");
    if (constraint.includes("roles_org_code")) return conflict("A role with that name already exists");
    if (constraint.includes("category_fields")) return conflict("That field key already exists on this category");
    return conflict("A record with those details already exists");
  }
  if (code === "23514") return invalid("The record breaks a data rule: " + constraint);
  if (code === "23503") return invalid("A referenced record does not exist");
  return null;
}

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e instanceof ZodError) {
    const fe: Record<string, string[]> = {};
    for (const i of e.issues) (fe[String(i.path[0] ?? "_")] ??= []).push(i.message);
    return invalid(e.issues[0]?.message ?? "Invalid input", fe);
  }
  return fromDbError(e) ?? new AppError("Something went wrong on the server", 500, "internal");
}
