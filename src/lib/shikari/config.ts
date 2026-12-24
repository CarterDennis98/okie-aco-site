import { z } from "zod";

/**
 * Shikari's setup, as the operator leaves it between drops: which parts of its backup an
 * export rewrites, and what becomes of the other Target groups in it. Whose profiles it runs
 * isn't in here: it runs everyone's (payload.ts).
 *
 * Stored as JSON (ShikariInstance.config), so it is validated BOTH ways: on the way in,
 * because a Server Action takes whatever is POSTed, and on the way out, because a column
 * holding last month's shape must still load -- field by field, so one setting that no
 * longer fits doesn't cost the operator the rest.
 */

const sectionFields = {
  profiles: z.boolean(),
  accounts: z.boolean(),
  imap: z.boolean(),
  proxies: z.boolean(),
  tasks: z.boolean(),
  misc: z.boolean(),
  wipes: z.boolean(),
  raffles: z.boolean(),
};

const sections = z.object(sectionFields).strict();

/**
 * Sections as stored. "raffles" and "misc" came on 2026-11-19, so a setup saved before then has
 * neither: it gets them as a fresh one does -- raffles ON, and misc OFF, since the Miscellaneous
 * line runs on Valor unless the operator says otherwise -- rather than losing every other
 * section's choice to the defaults.
 */
const storedSections = z.object({
  ...sectionFields,
  misc: z.boolean().default(false),
  raffles: z.boolean().default(true),
});

/**
 * Keep or clear, for another Target profile group -- keyed by its name as `groupKey` has it
 * ("targetsecondary"), since a name is what stays the same from one backup to the next.
 * Only the operator's own choices are stored; a group with none gets defaultGroupChoice.
 */
const groupChoices = z
  .record(z.string().regex(/^[a-z0-9]{1,60}$/), z.enum(["keep", "remove"]))
  .refine((choices) => Object.keys(choices).length <= 50, "Too many groups.");

export const shikariInstanceConfig = z
  .object({
    sections,
    groups: groupChoices,
  })
  .strict();

export type ShikariInstanceConfig = z.infer<typeof shikariInstanceConfig>;

/**
 * A fresh setup: every section but the Miscellaneous line (which runs on Valor until the
 * operator says otherwise), every group by its default.
 */
export function defaultInstanceConfig(): ShikariInstanceConfig {
  return {
    sections: {
      profiles: true,
      accounts: true,
      imap: true,
      proxies: true,
      tasks: true,
      misc: false,
      wipes: true,
      raffles: true,
    },
    groups: {},
  };
}

/**
 * A stored config, read leniently: a field that is missing or no longer the right shape
 * falls back to its default on its own, and a field that is no longer used is dropped -- as
 * the members and the main/backup side saved until 2026-12-24 are.
 */
const storedConfig = z.object({
  sections: storedSections.catch(defaultInstanceConfig().sections),
  groups: groupChoices.catch({}),
});

export function readInstanceConfig(raw: unknown): ShikariInstanceConfig {
  const parsed = storedConfig.safeParse(raw);
  return parsed.success ? parsed.data : defaultInstanceConfig();
}

/**
 * Whether Shikari runs the Miscellaneous line: its misc box, which is part of the tasks
 * section and means nothing with that off.
 */
export function runsMiscLine(config: Pick<ShikariInstanceConfig, "sections">): boolean {
  return config.sections.tasks && config.sections.misc;
}
