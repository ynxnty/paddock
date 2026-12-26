/** Keys of the persistent embeds that `/admin setup` installs, as stored in `persistent_messages`. */
export const PANEL_KEYS = ["queue", "rotation", "ta_ranking"] as const;

export type PanelKey = (typeof PANEL_KEYS)[number];
