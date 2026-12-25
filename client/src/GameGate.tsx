// Block interaction until essential assets and the first stable render are ready.
// Setup panels can run while the stage loads in the background.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { stagePacks } from "./packRequests";
import { beginRun, finishRun, frame, observeLoad, type Run } from "./gamePerformance";
import { GAME_ASSETS, type GateGame } from "./gameAssets";
import { GameGateContext, type GateHandle } from "./gameGateContext";
import { useGraphicsQuality } from "./graphicsQuality";

const SLOW_AFTER_MS = 30000;
const SWALLOWED = [
  "keydown", "keyup", "keypress",
  "pointerdown", "pointermove", "pointerup", "mousedown", "mousemove", "mouseup", "click",
  "touchstart", "touchmove", "touchend", "wheel",
];
const ACTIONS_ID = "game-gate-actions";

type Props = {
  game: GateGame;
  /** False while the game is mounted but hidden behind its leaderboard. */
  active?: boolean;
  onExit: () => void;
  onLoadingChange?: (loading: boolean) => void;
  children: (loading: boolean) => ReactNode;
};

export function GameGate(props: Props) {
  const [attempt, setAttempt] = useState(0);
  // Retrying remounts the game, so models that failed inside it are requested again.
  return <GateSession key={attempt} {...props} onRetry={() => setAttempt((value) => value + 1)} />;
}

function measureLoad(game: GateGame, phase: string, start: number | null) {
  if (start === null || typeof performance === "undefined" || typeof performance.measure !== "function") return;
  try {
    performance.measure(`arena:${game}:${phase}`, { start });
  } catch { /* Older browsers may only accept named marks. */ }
}

function GateSession({ game, active = true, onExit, onLoadingChange, onRetry, children }: Props & { onRetry: () => void }) {
  const { title, sceneOnDemand } = GAME_ASSETS[game];
  const { low, quality } = useGraphicsQuality();
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [assetsReady, setAssetsReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [slow, setSlow] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // Native stages have no web canvas to report back, so only their assets are awaited.
  const [sceneExpected, setSceneExpected] = useState(Platform.OS === "web" && !sceneOnDemand);
  const [sceneReady, setSceneReady] = useState(false);
  const assets = useRef({ ready: false, waiting: new Set<() => void>() });

  const playable = useRef({ ready: false, waiting: new Set<() => void>() });
  const run = useRef<Run | null>(null);
  const monitor = useRef<ReturnType<typeof observeLoad> | null>(null);
  const visible = useRef(false);
  const started = useRef<number | null>(null);
  const sceneStart = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    started.current = performance.now();
    run.current = beginRun(game, title, quality, started.current);
    monitor.current = observeLoad(run.current);
    return () => monitor.current?.close();
  }, []);

  // Only full-quality assets match the unmodified IDs. Smaller variants and
  // deferred models stay under the regular loader's selection rules.
  useLayoutEffect(() => {
    if (Platform.OS === "web" && quality === "high" && !assets.current.ready) {
      return stagePacks(GAME_ASSETS[game].models);
    }
  }, [game, quality]);

  const handle = useMemo<GateHandle>(() => ({
    frame() {
      const sample = run.current;
      if (sample && sample.elapsed < 10000) frame(sample, performance.now(), visible.current && !document.hidden);
    },
    whenAssetsReady(callback) {
      if (assets.current.ready) callback();
      else assets.current.waiting.add(callback);
      return () => assets.current.waiting.delete(callback);
    },
    isDeferred: id => GAME_ASSETS[game].deferred?.includes(id) ?? false,
    whenPlayable(callback) {
      if (playable.current.ready) callback();
      else playable.current.waiting.add(callback);
      return () => playable.current.waiting.delete(callback);
    },
    reportFailure: () => setFailed(true),
    sceneReady: () => setSceneReady(true),
    setSceneExpected(expected) {
      if (Platform.OS !== "web") return;
      sceneStart.current = expected ? performance.now() : null;
      setSceneExpected(expected);
      if (!expected) setSceneReady(false);
    },
    dismiss: () => setDismissed(true),
  }), [game]);

  // Start the parser and extra texture imports in the same commit as the
  // worker requests. All heavy loading stays behind the asynchronous imports.
  useLayoutEffect(() => {
    if (assets.current.ready) return;
    let live = true;
    setFailed(false);
    void (async () => {
      const { models, extras } = GAME_ASSETS[game];
      // Texture modules can start alongside the model loader.
      const [{ fetchCourtModel, willLoadModel }, extraTasks] = await Promise.all([
        import("./loadCourtModel"),
        Promise.resolve((extras?.() ?? []).map(task => task.then(() => true, () => false))),
      ]);
      if (!live) return;
      const tasks: Promise<unknown>[] = [
        ...models.filter(willLoadModel).map(fetchCourtModel),
        ...extraTasks.map(async task => { if (!await task) throw new Error("Texture load failed"); }),
      ];
      let done = 0;
      if (live) setProgress({ done, total: tasks.length });
      await Promise.all(tasks.map((task) => task.then(() => {
        done += 1;
        if (live) setProgress({ done, total: tasks.length });
      })));
      if (!live) return;
      if (run.current) run.current.assets = performance.now() - run.current.start;
      measureLoad(game, "assets", started.current);
      assets.current.ready = true;
      setAssetsReady(true);
      for (const callback of assets.current.waiting) callback();
      assets.current.waiting.clear();
    })().catch(() => {
      if (live) setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [game, quality]);

  // Cricket can accept setup input while the pitch and stadium load. Once the
  // player starts a match, enforce the same asset and render checks as any game.
  const setup = sceneOnDemand && Platform.OS === "web" && !sceneExpected;
  const loading = !dismissed && !setup && (failed || !assetsReady || (sceneExpected && !sceneReady));

  useEffect(() => {
    if (loading || dismissed || setup || !active) return;
    if (playable.current.ready && !sceneOnDemand) return;
    if (run.current && run.current.play === undefined) {
      monitor.current?.stopLoading();
      run.current.matchStart = sceneStart.current ?? undefined;
      finishRun(run.current, performance.now());
    }
    measureLoad(game, "playable", sceneStart.current ?? started.current);
    playable.current.ready = true;
    for (const callback of playable.current.waiting) callback();
    playable.current.waiting.clear();
  }, [loading, dismissed, setup, active, game, sceneOnDemand]);

  useEffect(() => {
    setSlow(false);
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    onLoadingChange?.(loading);
  }, [loading]);

  const covering = loading && active;
  visible.current = active && !loading && !setup && !dismissed;

  useLayoutEffect(() => {
    if (!covering || Platform.OS !== "web" || typeof window === "undefined") return;
    // Tab still reaches the buttons, and only then may Enter or Space press one, so mashing keys
    // during loading never leaves the game by accident.
    let tabbed = false;
    const block = (event: Event) => {
      const onAction = event.target instanceof Element && Boolean(event.target.closest("#" + ACTIONS_ID));
      if (event instanceof KeyboardEvent) {
        if (event.metaKey || event.ctrlKey || event.altKey) {
          event.stopImmediatePropagation();
          return;
        }
        if (event.key === "Tab") {
          tabbed = true;
          return;
        }
        if (tabbed && onAction && (event.key === "Enter" || event.key === " ")) return;
        event.preventDefault();
      } else if (onAction) {
        return;
      }
      event.stopImmediatePropagation();
    };
    for (const type of SWALLOWED) window.addEventListener(type, block, true);
    return () => {
      for (const type of SWALLOWED) window.removeEventListener(type, block, true);
    };
  }, [covering]);

  const percent = progress.total ? Math.round((progress.done / progress.total) * 90) + (assetsReady ? 5 : 0) : assetsReady ? 95 : 4;
  const trouble = failed || slow;

  // Progress ticks update the overlay without rebuilding the stage. Parent
  // props, gameplay state, context changes and the ready transition still flow.
  const stage = useMemo(() => children(loading), [children, loading]);
  return (
    <GameGateContext.Provider value={handle}>
      {/* Hidden, not unmounted: the stage has to mount and draw behind the loading screen. */}
      <View style={loading ? HIDDEN : null} pointerEvents={loading ? "none" : "auto"}>
        {stage}
      </View>
      <Modal visible={covering} transparent animationType="none" onRequestClose={() => {}}>
        <View nativeID="game-loading" style={styles.screen} accessibilityLabel={"Loading " + title}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {failed ? null : <ActivityIndicator size="large" color="#ffcf6b" />}
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {failed
              ? "The game could not finish downloading. Check your connection and try again."
              : slow
                ? "This is taking longer than usual…"
                : "Loading…"}
          </Text>
          <View nativeID={ACTIONS_ID} style={styles.actions}>
            {trouble ? (
              <Pressable accessibilityRole="button" style={[styles.button, styles.primary]} onPress={onRetry}>
                <Text style={styles.primaryLabel}>Retry</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" style={styles.button} onPress={onExit}>
              <Text style={styles.label}>Back to lobby</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </GameGateContext.Provider>
  );
}

const HIDDEN = { visibility: "hidden", opacity: Platform.OS === "web" ? 1 : 0 } as ViewStyle;

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, backgroundColor: "#0b0f1c", alignItems: "center", justifyContent: "center", gap: 18, padding: 24 },
  title: { color: "#ffe2a8", fontSize: 34, fontWeight: "900", letterSpacing: 0.5, textAlign: "center" },
  track: { width: "100%", maxWidth: 320, height: 8, borderRadius: 4, backgroundColor: "rgba(255, 226, 168, 0.16)", overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: "#ffcf6b" },
  status: { color: "#fff1d6", fontWeight: "700", textAlign: "center", maxWidth: 420 },
  actions: { flexDirection: "row", gap: 12, marginTop: 8 },
  button: { borderWidth: 1.5, borderColor: "rgba(240, 195, 106, 0.7)", borderRadius: 999, paddingVertical: 10, paddingHorizontal: 20 },
  primary: { backgroundColor: "#ffcf6b" },
  label: { color: "#fff1d6", fontWeight: "800" },
  primaryLabel: { color: "#2a160c", fontWeight: "900" },
});
