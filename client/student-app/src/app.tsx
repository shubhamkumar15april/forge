import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Bell, Menu, WifiOff } from "lucide-react";
import { APP_SCREENS, DEFAULT_LOOK, type AppSettings } from "@/lib/student-app/config";
import { Animation, SPEED } from "./components";
import { isPreview } from "./lib/mode";
import { hideSplash, isNative, matchStatusBar, onBackButton, onResume } from "./lib/native";
import { buildFeed, unreadCount } from "./lib/feed";
import { onReminderTap, setReminders } from "./lib/reminders";
import { goBack, hrefFor, parseRoute, useHash } from "./lib/route";
import { setState, syncIfStale, syncOnUse, useApp, type AppData } from "./lib/store";
import { applyTheme, useStill } from "./lib/theme";
import { useAppUpdate } from "./lib/update";
import { SideMenu } from "./menu";
import { Chats, ChatThread } from "./chat";
import { CourseDetail, Courses } from "./courses";
import { isAttending, LiveClass, LiveClasses, LiveStrip } from "./live";
import { Plans, Videos } from "./plans";
import { Attendance, Batch, Classes, EventDetail, Events, Fees, Home, Notices, Profile, type ScreenProps } from "./screens";
import { ShoutOuts } from "./shoutouts";
import { Leave, SlotDetail, Slots } from "./slots";
import { GuestJoin } from "./join";
import { Logo, SignIn } from "./sign-in";

function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30_000);
    const stop = onResume(tick);
    return () => { clearInterval(timer); stop(); };
  }, []);
  return now;
}

/** The admin's opening animation, once per launch and never longer than two seconds. */
function Opening({ data, settings, onDone }: { data: AppData; settings: AppSettings; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 1600);
    return () => clearTimeout(timer);
  }, [onDone]);
  return (
    <button type="button" className="opening bg-brand" onClick={onDone} aria-label="Skip opening animation">
      <Animation name={settings.motion.opening!} speed={SPEED[settings.motion.speed]} className="opening-animation" />
      <Logo brand={data.brand} />
      <strong>{data.brand?.name}</strong>
    </button>
  );
}

/** Menu or back on the left, the page's name, then the bell and the student's own page. */
function TopBar({ title, back, onMenu, unread, initials }: {
  title: ReactNode; back?: string; onMenu: () => void; unread: number; initials: string;
}) {
  return (
    <header className="bar">
      {back ? <a href={back} className="icon-button" aria-label="Back"><ArrowLeft size={24} aria-hidden="true" /></a>
        : <button type="button" className="icon-button" aria-label="Menu" onClick={onMenu}><Menu size={24} aria-hidden="true" /></button>}
      <div className="bar-title">{title ? <h1>{title}</h1> : null}</div>
      <a href={hrefFor("notices")} className="icon-button" aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}><Bell size={23} aria-hidden="true" />{unread ? <span className="unread" aria-hidden="true">{unread > 9 ? "9+" : unread}</span> : null}</a>
      <a href={hrefFor("profile")} className="avatar" aria-label="Profile">{initials}</a>
    </header>
  );
}

export function App() {
  const data = useApp();
  const hash = useHash();
  const route = parseRoute(hash);
  const now = useClock();
  const still = useStill();
  const update = useAppUpdate();
  const [opened, setOpened] = useState(isPreview());
  const [signingIn, setSigningIn] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const page = useRef<HTMLElement>(null);
  const palette = data.brand?.palette;
  const [finishOpening] = useState(() => () => setOpened(true));

  const theme = data.theme ?? data.content?.settings.look.theme ?? "system";
  useEffect(() => {
    const paint = () => matchStatusBar(applyTheme(palette ?? [], theme));
    paint();
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", paint);
    return () => media.removeEventListener("change", paint);
  }, [palette, theme]);

  const { font, size } = data.content?.settings.look ?? DEFAULT_LOOK;
  useEffect(() => { Object.assign(document.documentElement.dataset, { font, size }); }, [font, size]);
  const { content: held, me: self } = data;
  const feed = useMemo(() => (held && self ? buildFeed(held, self, now) : []), [held, self, now]);

  useEffect(() => { if (data.brand) document.title = data.brand.name; }, [data.brand]);
  useEffect(() => { if (data.phase !== "starting") hideSplash(); }, [data.phase]);
  const meetings = data.me?.meetings;
  useEffect(() => { if (data.phase === "ready" || data.phase === "signed-out") void setReminders(meetings ?? []).catch(() => undefined); }, [data.phase, meetings]);
  useEffect(onReminderTap, []);
  useEffect(() => onBackButton(() => {
    // Back puts the app behind the others and leaves the class running, as in a phone call.
    if (isAttending()) return false;
    if (!menuOpen) return goBack();
    setMenuOpen(false);
    return true;
  }), [menuOpen]);
  useEffect(() => {
    if (isPreview()) return;
    const online = () => { setState({ online: true }); syncIfStale(); };
    const offline = () => setState({ online: false });
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    window.addEventListener("pointerdown", syncOnUse, { passive: true });
    window.addEventListener("keydown", syncOnUse);
    const stop = onResume(syncIfStale);
    return () => {
      window.removeEventListener("pointerdown", syncOnUse);
      window.removeEventListener("keydown", syncOnUse);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      stop();
    };
  }, []);
  // Each screen starts at its top.
  useEffect(() => { page.current?.scrollTo(0, 0); }, [route.screen, route.id]);

  if (data.phase === "starting") return null;
  // A shared class link opens for anyone, signed in or not.
  if (hash.startsWith("#/join/")) return <GuestJoin key={hash} brand={data.brand} link={decodeURIComponent(hash.slice(7))} signedIn={data.phase === "ready" && Boolean(data.me)} />;
  if (data.phase !== "ready" || !data.me || !data.content || signingIn) {
    return (
      <SignIn
        brand={data.brand}
        notice={data.phase === "signed-out" ? data.notice : null}
        newPassword={data.phase === "new-password"}
        onCancel={signingIn && data.phase === "ready" && data.needsSignIn ? () => setSigningIn(false) : undefined}
      />
    );
  }

  const { me, content } = data;
  const props: ScreenProps = { data, me, content, now };
  const { student } = me;
  const { menu } = content.settings;
  // A page is called what the academy named its menu line.
  const name = menu.find((m) => m.target === `screen:${route.screen}`)?.label ?? APP_SCREENS.find((s) => s.key === route.screen)!.label;
  const { screen, id } = route;
  // Screens with a second level: the back arrow leads to their list.
  const nested = id && (screen === "events" || screen === "slots" || screen === "chat" || screen === "courses" || screen === "live");
  const body = screen === "home" ? <Home {...props} />
    : screen === "classes" ? <Classes {...props} />
      : screen === "batch" ? <Batch {...props} />
        : screen === "events" ? (id ? <EventDetail key={id} {...props} id={id} /> : <Events {...props} />)
          : screen === "slots" ? (id ? <SlotDetail {...props} id={id} /> : <Slots {...props} />)
            : screen === "chat" ? (id ? <ChatThread key={id} {...props} id={id} /> : <Chats {...props} />)
              : screen === "live" ? (id ? <LiveClass key={id} {...props} id={id} /> : <LiveClasses {...props} />)
              : screen === "practice" || screen === "diet" ? <Plans key={screen} kind={screen} {...props} />
                : screen === "shoutouts" ? <ShoutOuts {...props} />
                  : screen === "videos" ? <Videos {...props} />
                    : screen === "courses" ? (id ? <CourseDetail key={id} {...props} id={id} /> : <Courses {...props} />)
                    : screen === "fees" ? <Fees {...props} />
                      : screen === "attendance" ? <Attendance {...props} />
                        : screen === "leave" ? <Leave {...props} />
                          : screen === "notices" ? <Notices {...props} feed={feed} seen={data.seenNotice} />
                            : <Profile {...props} theme={theme} />;
  // The App designer opens the menu by going to #/menu.
  const previewMenu = isPreview() && hash === "#/menu";
  const showOpening = !opened && !still && Boolean(content.settings.motion.opening);
  return (
    <>
      <TopBar
        title={screen === "home" ? null : screen === "chat" && id ? (id === "academy" ? data.brand?.name : me.chats.find((c) => c.id === id)?.name) ?? name : name}
        back={nested ? hrefFor(screen) : undefined} onMenu={() => setMenuOpen(true)}
        unread={unreadCount(feed, data.seenNotice)}
        initials={`${student.firstName[0] ?? ""}${student.lastName[0] ?? ""}`.toUpperCase()}
      />
      <main ref={page} className={`page${screen === "chat" && id ? " chat-page" : ""}`}>
        {!data.online ? <p className="strip" role="status"><WifiOff size={16} aria-hidden="true" />Offline. Showing your saved information.</p> : null}
        {data.needsSignIn ? <p className="strip"><span>Sign in again to get updates.</span><button type="button" onClick={() => setSigningIn(true)}>Sign in</button></p> : null}
        {update ? <p className="strip"><span>A new version is ready.</span><button type="button" onClick={update}>Update</button></p> : null}
        {data.notice ? <p className="strip" role="status"><span>{data.notice}</span><button type="button" onClick={() => setState({ notice: null })}>OK</button></p> : null}
        {screen === "live" ? null : <LiveStrip me={me} now={now} />}
        {body}
      </main>
      <SideMenu open={menuOpen || previewMenu} data={data} items={menu} screen={screen} theme={theme}
        onClose={() => { setMenuOpen(false); if (previewMenu) location.hash = hrefFor("home"); }} />
      {showOpening ? <Opening data={data} settings={content.settings} onDone={finishOpening} /> : null}
      {!isNative && !isPreview() ? <InstallHint /> : null}
    </>
  );
}

const HINT_KEY = "forge.student.install-hint";
/** iPhones have no install button, so say how once. */
function InstallHint() {
  const [show, setShow] = useState(() => {
    const iphone = /iPhone|iPad/.test(navigator.userAgent);
    const installed = matchMedia("(display-mode: standalone)").matches;
    try { return iphone && !installed && !localStorage.getItem(HINT_KEY); } catch { return false; }
  });
  if (!show) return null;
  return (
    <div className="install card" role="note">
      <p><b>Keep this app on your phone.</b> In Safari, tap Share, then &ldquo;Add to Home Screen&rdquo;.</p>
      <button type="button" className="text-button" onClick={() => { try { localStorage.setItem(HINT_KEY, "1"); } catch { /* private window */ } setShow(false); }}>Got it</button>
    </div>
  );
}
