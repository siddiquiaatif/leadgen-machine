import { createTRPCReact } from "@trpc/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";

export const trpc = createTRPCReact<AppRouter>();

/** Inferred return types of every procedure, e.g. RouterOutputs["leadgen"]["leads"]["list"]. */
export type RouterOutputs = inferRouterOutputs<AppRouter>;
