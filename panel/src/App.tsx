import { useEffect, useState, type JSX } from "react";
import { ChatRail, Rail, Toasts, type Screen } from "./components";
import { Overview } from "./screens/Overview";
import { Stream } from "./screens/Stream";
import { Events } from "./screens/Events";
import { Chat } from "./screens/Chat";
import { AiUsage } from "./screens/AiUsage";
import { Moderation } from "./screens/Moderation";
import { People } from "./screens/People";
import { Commands } from "./screens/Commands";
import { Activity } from "./screens/Activity";
import { Settings } from "./screens/Settings";
import { Help } from "./screens/Help";
import { Songs } from "./screens/Songs";
import { Points } from "./screens/Points";
import { Donations } from "./screens/Donations";
import { Discord } from "./screens/Discord";
import { Voice } from "./screens/Voice";
import { Sounds } from "./screens/Sounds";
import { Videos } from "./screens/Videos";
import { Earnings } from "./screens/Earnings";
import { Statistics } from "./screens/Statistics";
import { Footer } from "./screens/About";
import { Health } from "./screens/Health";
import { Setup, SETUP_SKIPPED, type SetupState } from "./screens/Setup";
import { api } from "./api";
import { ChatRailContext, LiveProvider } from "./store";
import { GuideProvider } from "./guides";

/** Screens in menu order; `menu: false` ones open from links (the notice, Settings, Help, the tray). */
const SCREENS: Array<Screen & { render: () => JSX.Element; chat: boolean; menu?: false }> = [
  { id: "overview", label: "Overview", icon: "overview", render: () => <Overview />, chat: true },
  { id: "stream", label: "Stream", icon: "stream", render: () => <Stream />, chat: false },
  { id: "events", label: "Events", icon: "events", render: () => <Events />, chat: false },
  { id: "chat", label: "Chat", icon: "chat", render: () => <Chat />, chat: false },
  { id: "ai", label: "AI Usage", icon: "ai", render: () => <AiUsage />, chat: false },
  { id: "moderation", label: "Mod", icon: "mod", render: () => <Moderation />, chat: false },
  { id: "people", label: "People", icon: "people", render: () => <People />, chat: false },
  { id: "commands", label: "Bot Commands", icon: "commands", render: () => <Commands />, chat: false },
  { id: "points", label: "Points", icon: "points", render: () => <Points />, chat: false },
  { id: "donations", label: "Donations", icon: "donations", render: () => <Donations />, chat: false },
  { id: "earnings", label: "Earnings", icon: "earnings", render: () => <Earnings />, chat: false },
  { id: "stats", label: "Stats", icon: "stats", render: () => <Statistics />, chat: false },
  { id: "songs", label: "Songs", icon: "songs", render: () => <Songs />, chat: false },
  { id: "sounds", label: "Sounds", icon: "sounds", render: () => <Sounds />, chat: false },
  { id: "videos", label: "Videos", icon: "videos", render: () => <Videos />, chat: false },
  { id: "voice", label: "Bot Voice", icon: "voice", render: () => <Voice />, chat: false },
  { id: "discord", label: "Discord", icon: "discord", render: () => <Discord />, chat: false },
  { id: "activity", label: "Activity", icon: "activity", render: () => <Activity />, chat: false },
  { id: "settings", label: "Settings", icon: "settings", render: () => <Settings />, chat: false },
  { id: "help", label: "Help", icon: "help", render: () => <Help />, chat: false },
  { id: "health", label: "Health check", icon: "settings", render: () => <Health />, chat: false, menu: false },
];

function useRoute(): string {
  const read = () => window.location.hash.replace(/^#\/?/, "").split("?")[0] || "overview";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function App() {
  const route = useRoute();
  const [chatOpen, setChatOpen] = useState(() => localStorage.getItem("chatRail") !== "hidden");
  // First start (no Kick app or no streamer yet): the setup screen comes first, until done or skipped.
  const [firstStart, setFirstStart] = useState(false);
  useEffect(() => {
    if (localStorage.getItem(SETUP_SKIPPED) === "1") return;
    api<SetupState>("/api/setup")
      .then((s) => setFirstStart(!s.done))
      .catch(() => undefined);
  }, []);
  const screen = SCREENS.find((s) => s.id === route) ?? SCREENS[0]!;
  const setupShown = firstStart || route === "setup";
  useEffect(() => {
    document.title = `${setupShown ? "Set up" : screen.label} · StreamCamels`;
  }, [screen.label, setupShown]);
  const setChat = (open: boolean) => {
    localStorage.setItem("chatRail", open ? "shown" : "hidden");
    setChatOpen(open);
  };
  if (setupShown) {
    return (
      <LiveProvider>
        <GuideProvider>
          <div className="shell">
            <Setup
              onClose={() => {
                setFirstStart(false);
                window.location.hash = "#/overview";
              }}
            />
          </div>
        </GuideProvider>
        <Toasts />
      </LiveProvider>
    );
  }
  return (
    <LiveProvider>
      <ChatRailContext.Provider value={{ open: chatOpen, setOpen: setChat }}>
        <GuideProvider>
          <div className="shell">
            <Rail screens={SCREENS.filter((s) => s.menu !== false)} active={screen.id === "health" ? "settings" : screen.id} />
            <div className="page">
              <div className="page-body">
                {screen.render()}
                {screen.chat && chatOpen ? <ChatRail onHide={() => setChat(false)} /> : null}
              </div>
              <Footer />
            </div>
          </div>
        </GuideProvider>
      </ChatRailContext.Provider>
      <Toasts />
    </LiveProvider>
  );
}
