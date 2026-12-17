import { api } from "@/server/http/api";

export const GET = api(async (_req, a) => ({ userId: a.userId, userCode: a.userCode, fullName: a.fullName, roles: a.roleNames, permissions: [...a.permissions].sort(), allLocations: a.allLocations }));
