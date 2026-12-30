import {
  ChartLine,
  FileText,
  GitBranch,
  MessageCircle,
  Rss,
  Search,
  Shapes,
  UserRound,
  Users,
} from "lucide-react";
import type { ComponentType } from "react";

export type NavItem = {
  id:
    | "feed"
    | "chat"
    | "entities"
    | "search"
    | "profile"
    | "sources"
    | "dashboard"
    | "engine"
    | "users";
  to:
    | "/"
    | "/chat"
    | "/entities"
    | "/search"
    | "/profile"
    | "/sources"
    | "/engine"
    | "/dashboard"
    | "/users"
    | null; // null = no page yet
  Icon: ComponentType<{ "aria-hidden"?: boolean }>;
  group: "main" | "owner";
  ownerOnly?: boolean; // hidden unless the server says this user is the project owner
};

// Pages with a route fill `to`; without one it is null (shown grey, label "Sắp có").
export const NAV_ITEMS: readonly NavItem[] = [
  { id: "feed", to: "/", Icon: FileText, group: "main" },
  { id: "chat", to: "/chat", Icon: MessageCircle, group: "main" },
  { id: "entities", to: "/entities", Icon: Shapes, group: "main" },
  { id: "search", to: "/search", Icon: Search, group: "main" },
  { id: "profile", to: "/profile", Icon: UserRound, group: "main" },
  { id: "dashboard", to: "/dashboard", Icon: ChartLine, group: "owner", ownerOnly: true },
  { id: "sources", to: "/sources", Icon: Rss, group: "owner", ownerOnly: true },
  { id: "engine", to: "/engine", Icon: GitBranch, group: "owner", ownerOnly: true },
  { id: "users", to: "/users", Icon: Users, group: "owner", ownerOnly: true },
];
