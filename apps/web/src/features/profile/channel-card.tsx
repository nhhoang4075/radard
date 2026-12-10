/** "Kênh nhận tin": read only for now; linking Telegram from the web does not exist yet. */
import { strings } from "../../lib/strings.vi.ts";
import { Badge, Card } from "../../ui/index.ts";
import type { Profile } from "./types.ts";

export function ChannelCard({ profile }: { profile: Profile }) {
  const t = strings.profile.channel;
  const telegram = profile.channels.find((c) => c.channel === "telegram");
  const [status, text] = !telegram?.connected
    ? (["off", t.notConnected] as const)
    : telegram.enabled
      ? (["ok", t.receiving] as const)
      : (["warn", t.paused] as const);
  return (
    <Card className="pf-card">
      <span className="rd-label">{t.label}</span>
      <h2>{t.title}</h2>
      <p className="pf-muted">{t.when(profile.digest.hourVn, profile.digest.maxItems)}</p>
      <div className="pf-channel">
        <b>Telegram</b>
        <Badge status={status}>{text}</Badge>
      </div>
      <div className="pf-channel pf-muted">
        <span>{t.later}</span>
        <Badge status="off">{strings.nav.soon}</Badge>
      </div>
    </Card>
  );
}
