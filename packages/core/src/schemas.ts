import { z } from "zod";

export const PlatformSchema = z.enum(["Android", "iOS", "Windows", "macOS", "Linux", "Web", "Samsung TV", "LG TV", "Android TV", "Other"]);
export const ChannelSchema = z.enum(["dev", "beta", "internal", "production"]);
export const PrioritySchema = z.enum(["low", "medium", "high", "critical"]);
export const TaskTypeSchema = z.enum(["manual", "regression", "smoke", "exploratory", "ui", "performance"]);
export const ResultStatusSchema = z.enum(["todo", "in_progress", "passed", "failed", "blocked", "skipped"]);
export const VersionStatusSchema = z.enum(["planned", "testing", "released"]);
export const RunFilterSchema = z.enum(["all", "smoke", "regression"]);
export const ScopeTypeSchema = z.enum(["all", "projects", "apps"]);
export const PermissionSchema = z.enum(["read", "write"]);

/**
 * Every field optional, WITHOUT the create defaults. In zod 4 `.partial()`
 * keeps defaults, so a PATCH that only renames something would reset every
 * other defaulted field (description, color, priority, …).
 */
function updateSchema<T extends z.ZodRawShape>(create: z.ZodObject<T>) {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(create.shape)) {
    const inner = field instanceof z.ZodDefault ? field.unwrap() : field;
    shape[key] = (inner as z.ZodType).optional();
  }
  return z.object(shape) as unknown as ReturnType<z.ZodObject<T>["partial"]>;
}

export const slugSchema = z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase kebab-case");

export const CreateProjectSchema = z.object({
  name: z.string().min(1).max(120), slug: slugSchema.optional(),
  description: z.string().max(2000).default(""), color: z.string().max(20).default("#6366f1"),
  icon: z.string().max(8).default("📁"),
});
export const UpdateProjectSchema = updateSchema(CreateProjectSchema);

export const CreateAppSchema = z.object({
  name: z.string().min(1).max(120), slug: slugSchema.optional(), tech: z.string().max(200).default(""),
  repoUrl: z.string().max(500).default(""), color: z.string().max(20).default("#0ea5e9"),
});
export const UpdateAppSchema = updateSchema(CreateAppSchema).extend({ archived: z.boolean().optional() });

export const CreateVersionSchema = z.object({
  name: z.string().min(1).max(40), status: VersionStatusSchema.default("planned"),
  targetDate: z.number().int().nullable().optional(), notes: z.string().max(2000).default(""),
});
export const UpdateVersionSchema = updateSchema(CreateVersionSchema);

export const CreateTargetSchema = z.object({
  platform: PlatformSchema, displayName: z.string().min(1).max(120),
  distributionNotes: z.string().max(2000).default(""),
});
export const UpdateTargetSchema = updateSchema(CreateTargetSchema).extend({ archived: z.boolean().optional() });

export const CreateBuildSchema = z.object({
  target: z.string().min(1), version: z.string().min(1).max(40), buildNumber: z.string().min(1).max(40),
  channel: ChannelSchema.default("internal"), appVersion: z.string().optional(),
  appVersionId: z.string().optional(), notes: z.string().max(2000).default(""),
  startRun: RunFilterSchema.optional(), // omit => no run; value => create run with that filter
});
export const BuildInputSchema = CreateBuildSchema.omit({ target: true }).extend({ targetId: z.string().min(1) });

export const TaskInputSchema = z.object({
  project: z.string().min(1),
  apps: z.array(z.string().min(1)).min(1),
  targets: z.array(z.string().min(1)).optional(), // restriction; omit/empty = all targets of apps
  title: z.string().min(1).max(200), description: z.string().max(10000).default(""),
  steps: z.array(z.string().max(1000)).default([]), expected: z.string().max(2000).default(""),
  tags: z.array(z.string().min(1).max(40)).default([]), priority: PrioritySchema.default("medium"),
  type: TaskTypeSchema.default("manual"), refs: z.array(z.string().max(300)).default([]),
});
export const CreateTaskSchema = TaskInputSchema;
export const UpdateTaskSchema = updateSchema(TaskInputSchema).extend({
  archived: z.boolean().optional(), source: z.string().max(80).optional(),
});
export const BulkTaskSchema = z.object({ project: z.string().min(1), tasks: z.array(TaskInputSchema.omit({ project: true })).min(1).max(100) });

export const CreateRunSchema = z.object({ filter: RunFilterSchema.default("all"), tag: z.string().max(40).optional() });
export const CompleteRunSchema = z.object({});

export const RecordResultSchema = z.object({
  task: z.string().min(1), status: ResultStatusSchema, note: z.string().max(2000).optional(),
});
/** `updatedAt` is the one returned by the mark being undone; a newer change is never undone. */
export const UndoResultSchema = z.object({ updatedAt: z.number().int() });
export const PullNewTasksSchema = z.object({ filter: RunFilterSchema.optional(), tag: z.string().max(40).optional() });

export const CommentSchema = z.object({ text: z.string().min(1).max(5000) });
export const CreateApiKeySchema = z.object({
  name: z.string().min(1).max(80), scopeType: ScopeTypeSchema.default("all"),
  scopeIds: z.array(z.string().min(1)).default([]), permission: PermissionSchema.default("read"),
});
export const LoginSchema = z.object({ username: z.string().min(1), password: z.string().min(1) });
export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8, "New password must be at least 8 characters").max(200),
});

export const PaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});

export const TaskFiltersSchema = z.object({
  project: z.string().optional(), app: z.string().optional(), target: z.string().optional(),
  status: ResultStatusSchema.optional(), priority: PrioritySchema.optional(), type: TaskTypeSchema.optional(),
  tag: z.string().optional(), source: z.string().optional(), q: z.string().optional(),
  // Not z.coerce.boolean(): that turns the string "false" into true.
  archived: z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1").optional(),
}).merge(PaginationSchema);

export const ErrorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;
export type CreateBuildInput = z.infer<typeof CreateBuildSchema>;
