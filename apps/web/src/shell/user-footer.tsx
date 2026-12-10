import { LogOut } from "lucide-react";
import { strings } from "../lib/strings.vi.ts";
import { IconButton } from "../ui/icon-button/index.ts";

/** Sidebar footer: initial, name and a sign-out icon on one row. */
export function UserFooter({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  return (
    <div className="rd-user">
      <span className="rd-avatar" aria-hidden="true">
        {name.trim().charAt(0).toUpperCase()}
      </span>
      <span className="rd-user-name" title={name}>
        {name}
      </span>
      <IconButton quiet label={strings.home.signOut} onClick={onSignOut}>
        <LogOut aria-hidden />
      </IconButton>
    </div>
  );
}
