/** Ready-made social platforms shown in Social media and Settings. Add any other platform from the UI. */
export interface SocialPreset {
  key: string; label: string; hint: string; short: string;
}

export const SOCIAL_PRESETS: SocialPreset[] = [
  { key: "x", label: "X / Twitter", short: "X", hint: "Use your X API v2 post endpoint or an automation gateway." },
  { key: "linkedin", label: "LinkedIn", short: "in", hint: "Use your LinkedIn posts endpoint or an automation gateway." },
  { key: "instagram", label: "Instagram", short: "IG", hint: "Instagram publishing needs a media container; point this at your gateway." },
  { key: "tiktok", label: "TikTok", short: "TT", hint: "Point this at your TikTok publishing gateway." },
  { key: "facebook", label: "Facebook", short: "fb", hint: "Use the page feed endpoint or an automation gateway." },
  { key: "blog", label: "Blog", short: "BL", hint: "Any internal or external blog publishing endpoint." },
  { key: "youtube", label: "YouTube", short: "YT", hint: "YouTube community post or video notification gateway." },
  { key: "discord", label: "Discord", short: "DC", hint: "Discord webhook endpoint for channel notifications." },
  { key: "slack", label: "Slack", short: "SL", hint: "Slack incoming webhook endpoint." },
];
