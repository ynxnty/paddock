import { readFileSync } from "node:fs";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

const snowflakeSchema = z.string().regex(/^\d{17,20}$/, "Must be a valid Discord snowflake ID");

export const courseConfigSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Course ID must be a lowercase kebab-case slug"),
  name: z.string().min(1).max(100),
  laps: z.number().int().positive(),
  active: z.boolean().default(true),
  record_holder_role_id: snowflakeSchema,
});

export const mapConfigSchema = z
  .object({
    courses: z.array(courseConfigSchema).min(3, "At least 3 courses are required for rotation"),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const [index, course] of value.courses.entries()) {
      if (seen.has(course.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["courses", index, "id"],
          message: `Duplicate course ID: ${course.id}`,
        });
      }
      seen.add(course.id);
    }
  });

export type CourseConfig = z.infer<typeof courseConfigSchema>;
export type MapConfig = z.infer<typeof mapConfigSchema>;

export function parseMapConfig(rawYaml: string): MapConfig {
  const parsed: unknown = parseYaml(rawYaml);
  return mapConfigSchema.parse(parsed);
}

export function loadMapConfig(filePath: string): MapConfig {
  const rawYaml = readFileSync(filePath, "utf8");
  return parseMapConfig(rawYaml);
}
