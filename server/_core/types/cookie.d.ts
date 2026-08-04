declare module "cookie" {
  export function parse(
    str: string,
    options?: Record<string, unknown>
  ): Record<string, string>;

  /**
   * This ambient declaration shadows the real `cookie` package types across the
   * whole project, so anything imported from `cookie` must be declared here or
   * it will appear not to exist even though it works at runtime. `serialize` is
   * declared for the local auth stack, which writes Set-Cookie headers directly.
   */
  export interface SerializeOptions {
    domain?: string;
    encode?: (value: string) => string;
    expires?: Date;
    httpOnly?: boolean;
    maxAge?: number;
    partitioned?: boolean;
    path?: string;
    priority?: "low" | "medium" | "high";
    sameSite?: "lax" | "strict" | "none" | boolean;
    secure?: boolean;
  }

  export function serialize(
    name: string,
    val: string,
    options?: SerializeOptions
  ): string;
}
