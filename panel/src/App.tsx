import { useEffect, useRef, useState, type JSX } from "react";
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
import { Failsafe } from "./failed";
import { hasUnsaved, leave, LeaveGuard } from "./unsaved";

/** Screens in menu order; `menu: false` ones open from links (the notice, Settings, Help, the tray). */
const SCREENS: Array<Screen & { render: () => JSX.Element; chat: boolean; menu?: false }> = [
  { id: "overview", label: "Overview", icon: "overview", render: () => <Overview />, chat: true },
  { id: "stream", label: "Stream", icon: "stream", render: () => <Stream />, chat: false },
  { id: "events", label: "Events", icon: "events", render: () => <Events />, chat: false },
  { id: "chat", label: "Chat", icon: "chat", render: () => <Chat />, chat: false },
  { id: "ai", label: "AI Usage", icon: "ai", render: () => <AiUsage />, chat: false },
  { id: "moderation", label: "Mod", icon: "mod", render: () => <Moderation />, chat: false },
  { id: "people", label: "People", icon: "people", render: () => <People />, chat: false },
  { id: "commands", label: "Commands", icon: "commands", render: () => <Commands />, chat: false },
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
  // The address of the screen that shows: a form with unsaved changes keeps it until the streamer lets them go.
  const shown = useRef(window.location.hash);
  useEffect(() => {
    const on = () => {
      const next = window.location.hash;
      if (hasUnsaved() && read() !== (shown.current.replace(/^#\/?/, "").split("?")[0] || "overview")) {
        window.history.replaceState(null, "", shown.current || "#/overview");
        return leave(() => void (window.location.hash = next));
      }
      shown.current = next;
      setRoute(read());
    };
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
  const bar = TITLE_BAR ? <TitleBar page={setupShown ? "Set up" : screen.label} /> : null;
  if (setupShown) {
    return (
      <LiveProvider>
        {bar}
        <GuideProvider>
          <div className="shell">
            <Failsafe key="setup" screen={{ id: "setup", label: "Set up" }}>
              <Setup
                onClose={() => {
                  setFirstStart(false);
                  window.location.hash = "#/overview";
                }}
              />
            </Failsafe>
          </div>
        </GuideProvider>
        <Toasts />
        <LeaveGuard />
      </LiveProvider>
    );
  }
  return (
    <LiveProvider>
      {bar}
      <ChatRailContext.Provider value={{ open: chatOpen, setOpen: setChat }}>
        <GuideProvider>
          <div className="shell">
            <Rail screens={SCREENS.filter((s) => s.menu !== false)} active={screen.id === "health" ? "settings" : screen.id} />
            <div className="page">
              <div className="page-body">
                <Failsafe key={screen.id} screen={screen}>
                  {screen.render()}
                </Failsafe>
                {screen.chat && chatOpen ? (
                  <Failsafe small="The chat could not be shown here.">
                    <ChatRail onHide={() => setChat(false)} />
                  </Failsafe>
                ) : null}
              </div>
              <Failsafe>
                <Footer />
              </Failsafe>
            </div>
          </div>
        </GuideProvider>
      </ChatRailContext.Provider>
      <Toasts />
      <LeaveGuard />
    </LiveProvider>
  );
}

/** Height of our own title bar in the desktop app (its window has no system one); 0 in a browser or on a phone. */
const TITLE_BAR = (window as { camelbotApp?: { titleBar?: number } }).camelbotApp?.titleBar ?? 0;
if (TITLE_BAR) {
  document.documentElement.style.setProperty("--tbar", `${TITLE_BAR}px`);
  document.documentElement.classList.add("has-tbar");
}

/** The app window's title bar (owner's pick "B Wordmark", 13 Dec 2026): the icon, the StreamCamels wordmark and the
 *  page. The whole bar moves the window; the system draws its own minimise, maximise and close buttons over the right. */
function TitleBar({ page }: { page: string }) {
  return (
    <div className="titlebar">
      <img className="titlebar-icon" src="/icons/icon-192.png" alt="" />
      <img className="titlebar-word" src="/brand/streamcamels-wordmark.svg" alt="StreamCamels" />
      <span className="titlebar-sep" />
      <span className="titlebar-page">{page}</span>
    </div>
  );
}
