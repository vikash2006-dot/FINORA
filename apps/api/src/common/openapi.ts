import { ApiBody, type ApiBodyOptions } from "@nestjs/swagger";
import { z } from "zod";

export function JsonBody(schema: z.ZodType): MethodDecorator {
  // Zod emits OpenAPI 3.0 at runtime; its static return type also includes JSON Schema dialects.
  const { $schema: dialect, ...specification } = z.toJSONSchema(schema, {
    target: "openapi-3.0",
    io: "input",
  });
  void dialect;
  return ApiBody({
    schema: specification as Extract<
      ApiBodyOptions,
      { schema: unknown }
    >["schema"],
  });
}
