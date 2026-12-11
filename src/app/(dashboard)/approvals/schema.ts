import { z } from "zod";

export const approvalActionInputSchema = z.object({
  actionLogId: z.uuid("That action id is not valid."),
});
