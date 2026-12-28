import { z } from "zod";

export const REVIEW_DOC_ID = /^rd_[A-Za-z0-9_-]{8,40}$/;

export const reviewDocSummarySchema = z.object({
  id: z.string(),
  threadId: z.string(),
  path: z.string(),
  previousPath: z.string().nullable(),
  changeKind: z.string(),
  additions: z.number(),
  deletions: z.number(),
  base: z.string(),
  baseRef: z.string(),
  pinnedAt: z.number(),
});
export type ReviewDocSummary = z.infer<typeof reviewDocSummarySchema>;

const sideSchema = z.object({ path: z.string(), content: z.string() });

export const reviewDocSchema = reviewDocSummarySchema.extend({
  patch: z.string(),
  patchTruncated: z.boolean(),
  oldContent: sideSchema.nullable(),
  newContent: sideSchema.nullable(),
});
export type ReviewDoc = z.infer<typeof reviewDocSchema>;

const idInput = z.object({ id: z.string().regex(REVIEW_DOC_ID) }).strict();

// A plain object, not defineRpcContract(): the app bundle includes this file, and Git installs
// have no @get-bb/plugin-sdk to bundle.
export const reviewDocsContract = {
  summary: {
    experimental_description:
      "Path, change kind and line counts of one pinned review document, or null when no document has that id.",
    input: idInput,
    output: reviewDocSummarySchema.nullable(),
  },
  doc: {
    experimental_description:
      "One pinned review document with its patch and both file sides, or null when no document has that id.",
    input: idInput,
    output: reviewDocSchema.nullable(),
  },
};

export function basename(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? path : path.slice(index + 1);
}
