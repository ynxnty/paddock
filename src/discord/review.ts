import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { encodeCustomId } from "./customId.js";

/** How the review messages for Staff show each status. */
export const REVIEW_STATUS_STYLES = {
  PENDING: { label: "承認待ち", color: 0xd29922 },
  APPROVED: { label: "承認済み", color: 0x238636 },
  REJECTED: { label: "却下", color: 0xda3633 },
} as const;

/** Buttons with the customIds `<domain>:approve:<id>` and `<domain>:reject:<id>`. */
export function reviewButtons(
  domain: "ta" | "report",
  id: number,
): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(encodeCustomId({ domain, action: "approve", id: String(id) }))
      .setLabel("承認")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(encodeCustomId({ domain, action: "reject", id: String(id) }))
      .setLabel("却下")
      .setStyle(ButtonStyle.Danger),
  );
}
