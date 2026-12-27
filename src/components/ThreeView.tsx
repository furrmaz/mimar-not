import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { BuildingLayout } from "../geometry/layout";
import { siteLevels } from "../geometry/layout";
import { LAYERS, buildModel, defaultLayers, zoningEnvelope3D, setGlassEnv, setGlassGlow, setGlassInside, type LayerId, type ModelOptions } from "../geometry/model3d";
import { AMBIENCE_NAMES, shotAt, shotsDuration, tourStops, videoShots, type Ambience, type CamPose, type Shot, type TourStop } from "../geometry/tour";
import { planFrame, planSVG } from "../geometry/svg";
import { ModelSummary } from "./ModelSummary";
import type { AuditResult } from "../geometry/audit";
import type { Program } from "../shared/schema";
import { parkingStalls, sitePool, zoningCheck } from "../geometry/zoning";
import { saveOutput } from "../store";
import { RenderDialog, type RenderCapture } from "./RenderDialog";
import { aspectValue, nearestAspect, type CameraInfo } from "../shared/render";
import { MAX_VIDEO_SHOTS, type VideoShotReq } from "../shared/videorender";
import { callRenderVideo, videoRenderInfo, type VideoRenderInfo } from "../platform";
import { FACING_NAMES, MONTHS, facingFromText, sunAngles, sunVector, type Facing } from "../geometry/sun";
import { FURNITURE_CATALOG, furnishFloor, furnitureKey, furnitureLabel, newFurniture, roomSig, rotateFurniture, type Furniture, type FurnitureKind } from "../geometry/furniture";
import { INTERIOR_STYLES, effectiveInteriorStyle, interiorStyle } from "../geometry/interior";
import { InteriorPanel } from "./InteriorPanel";
import { freeNear, walkObstacles, walkSpawn, walkBlocked, type WalkWorld } from "../geometry/walk";

type Mode = "dis" | "duzen" | "gezi";

export function ThreeView({ layout, program, refImages = [], onSettings, viewer = false, onChange, audit, credits = [], initialLayers }: { /** Açılışta açık/kapalı katmanlar (ör. müşteri linkinde akıllı ev) */ initialLayers?: Partial<Record<LayerId, boolean>>; layout: BuildingLayout; program: Program; /** Proje denetimi (verilmezse özet kartı kendisi hesaplar) */ audit?: AuditResult | null; refImages?: string[]; onSettings?: () => void; /** Müşteri görünümü: render ve dışa aktarma düğmeleri gizlenir */ viewer?: boolean; /** İç mekân düzenlemesini projeye yazar (yoksa düzenleme kapalı) */ onChange?: (p: Program) => void; /** Tanıtım videosu kapanışında yazılacaklar (ofis, mimar, iletişim) */ credits?: string[] }) {
  const [rendering, setRendering] = useState(false);
  /** dis: dış görünüm (yörünge), duzen: iç mekân düzenleme (seçili kat, kesik), gezi: birinci şahıs gezinti */
  const [mode, setMode] = useState<Mode>("dis");
  const groundLevel = (layout.floors.find((f) => f.z >= 0) ?? layout.floors[0]).level;
  const [level, setLevel] = useState<number>(groundLevel);
  const floor = layout.floors.find((f) => f.level === level) ?? layout.floors[0];
  const [sel, setSel] = useState<string | null>(null);
  /** İç mekân denetim / aydınlatma paneli */
  const [panel, setPanel] = useState(true);
  const styleId = effectiveInteriorStyle(program);
  const items = useMemo(() => furnishFloor(floor), [floor]);
  const selItem = items.find((f) => f.id === sel) ?? null;
  const canEdit = !viewer && !!onChange;
  /** Gezinti durumu (her karede okunur) */
  const walk = useRef({ x: 0, z: 0, yaw: 0, pitch: 0, keys: new Set<string>(), joy: { x: 0, y: 0 }, last: 0, world: null as WalkWorld | null, floorZ: 0 });
  /** Olay dinleyicilerinin okuduğu güncel durum */
  const live = useRef({ mode, level, items, sel, lastClick: null as { x: number; y: number } | null, commit: (_: Furniture[]) => {}, select: (_: string | null) => {}, step: (_: number) => {},
    /** Sunum turu / video: her karede kamerayı süren betik ve çizimden sonra çalışan kayıt adımı */
    script: null as ((t: number) => void) | null, after: null as (() => void) | null });
  /** Gezintiye geçerken uygulanacak konum (oda durağı) */
  const pendingWalk = useRef<{ x: number; z: number; yaw: number; pitch: number } | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; model: THREE.Group | null;
    composer: EffectComposer; gtao: GTAOPass; bloom: UnrealBloomPass; nightSky: THREE.Texture; porch: THREE.PointLight; sky: Sky; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; envReal: THREE.Texture; real: boolean;
    fill: THREE.AmbientLight; marker: THREE.BoxHelper | null; rig: THREE.Group; resize: () => void;
  } | null>(null);
  const [opts, setOpts] = useState<ModelOptions>({ showRoof: true, maxLevel: null, cutaway: false, realistic: true });
  /** Ayrık görünüm (katlar havada ayrılır) ve katman görünürlüğü */
  const [exploded, setExploded] = useState(false);
  const [layers, setLayers] = useState<Record<LayerId, boolean>>(() => ({ ...defaultLayers(), ...(initialLayers ?? {}) }));
  const [summary, setSummary] = useState(true);
  /** Sanal gerçeklik: tarayıcı immersive-vr destekliyor mu (null = bilinmiyor), oturum açık mı */
  const [xrOk, setXrOk] = useState<boolean | null>(null);
  const [inXr, setInXr] = useState(false);
  const explodeGap = Math.max(2.4, layout.H * 0.9);
  /** Güneş çalışması: ay ve saate göre gölge (kapalıyken sabit sunum ışığı) */
  const [sun, setSun] = useState<{ on: boolean; facing: Facing; month: number; hour: number }>(() => ({ on: false, facing: facingFromText(program.site?.orientation), month: 6, hour: 13 }));
  /** Işık: gündüz / gün batımı / gece (gerçekçi görünümde) */
  const [ambience, setAmbienceState] = useState<Ambience>("gunduz");
  /** Sunum turu ya da video kaydı sürüyor: model mobilyalı kurulur, kamera betikle sürülür */
  const [tour, setTour] = useState<null | { kind: "play" | "record" | "keys"; caption?: { title?: string; sub?: string; key: string }; progress: number }>(null);
  const tourRef = useRef<{ cancel: boolean } | null>(null);
  const [recAsk, setRecAsk] = useState(false);
  /** Render'lı (fotogerçekçi) video seçeneği ve durumu */
  const [recReal, setRecReal] = useState(false);
  const [vInfo, setVInfo] = useState<VideoRenderInfo | null>(null);
  const [vJob, setVJob] = useState<null | { stage: string; error?: string; started: number; compose?: boolean }>(null);
  const vAbort = useRef<AbortController | null>(null);
  useEffect(() => { if (recAsk && !viewer && !vInfo) void videoRenderInfo().then(setVInfo); }, [recAsk]);
  const recPreview = useRef<HTMLDivElement>(null);
  /** Gezintide konum (mini plan ve oda kartı için) */
  const [pos, setPos] = useState<{ x: number; z: number; yaw: number } | null>(null);

  // Sahne kurulumu (bir kez)
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    // WebXR (Meta Quest vb.): "VR'da gez" ile kamera bir taşıyıcıya (rig) bağlanır, gözlük başı onun içinde hareket eder
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType("local-floor");
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeef2f5);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
    const rig = new THREE.Group();
    rig.name = "xr-rig";
    rig.add(camera);
    scene.add(rig);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2.05;
    const hemi = new THREE.HemisphereLight(0xffffff, 0xb8c4a0, 1.1);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
    sun.position.set(-18, 30, -22);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.025;
    Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 200 });
    scene.add(sun);
    scene.add(sun.target);

    // Gökyüzü + ondan üretilen çevre yansıması (gerçekçi görünüm)
    const sky = new Sky();
    sky.scale.setScalar(1500);
    const u = sky.material.uniforms;
    u.turbidity.value = 4;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.8;
    // güneş: ön cepheye (sokak, -z) sağ önden, öğleden sonra; gölgeler sol arkaya düşer, iki cephe arasında ışık-gölge farkı olur
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 40), THREE.MathUtils.degToRad(140));
    u.sunPosition.value.copy(sunDir);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const skyScene = new THREE.Scene();
    const skyCopy = new Sky();
    skyCopy.scale.setScalar(1500);
    Object.assign(skyCopy.material.uniforms.sunPosition.value, sunDir);
    for (const k of ["turbidity", "rayleigh", "mieCoefficient", "mieDirectionalG"] as const) skyCopy.material.uniforms[k].value = u[k].value;
    skyScene.add(skyCopy);
    const envReal = pmrem.fromScene(skyScene, 0, 0.1, 2000).texture;
    sun.userData.dir = sunDir;

    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const gtao = new GTAOPass(scene, camera, 1, 1);
    gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1, thickness: 1, scale: 1.2 });
    gtao.blendIntensity = 0.85;
    composer.addPass(gtao);
    // gece ve gün batımında yanan pencere / lamba ışıması (gündüz kapalı: performans)
    const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.5, 0.85);
    bloom.enabled = false;
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    const nightSky = makeNightSky();
    // giriş önünde sıcak ışık (yalnız gece)
    const porch = new THREE.PointLight(0xffc27a, 0, 9, 2);
    scene.add(porch);
    // iç mekân dolgu ışığı (gezinti ve düzenlemede açılır)
    const fill = new THREE.AmbientLight(0xfff4e6, 0);
    scene.add(fill);
    ctx.current = { renderer, scene, camera, controls, model: null, composer, gtao, bloom, nightSky, porch, sky, sun, hemi, envReal, real: false, fill, marker: null, rig, resize: () => {} };
    (window as unknown as { __mn3d?: unknown }).__mn3d = ctx.current; // test ve hata ayıklama için
    (window as unknown as { __mnwalk?: unknown }).__mnwalk = walk.current;

    // ---- işaretçi olayları: düzenlemede mobilya seç/sürükle, gezintide bakış
    const ray = new THREE.Raycaster();
    const ndc = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    };
    const furnGroups = () => {
      const out: THREE.Object3D[] = [];
      ctx.current?.model?.traverse((o) => { if (o.name === "Mobilya" && o.userData.level === live.current.level) out.push(...o.children); });
      return out;
    };
    const planeHit = (e: PointerEvent, y: number) => {
      ray.setFromCamera(ndc(e), camera);
      const p = new THREE.Vector3();
      return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), p) ? p : null;
    };
    let drag: { g: THREE.Object3D; off: THREE.Vector3; y: number; moved: boolean; id: string } | null = null;
    let look: { id: number; x: number; y: number } | null = null;
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      const L = live.current;
      down = { x: e.clientX, y: e.clientY };
      if (L.mode === "gezi") {
        look = { id: e.pointerId, x: e.clientX, y: e.clientY };
        renderer.domElement.setPointerCapture(e.pointerId);
        return;
      }
      if (L.mode !== "duzen") return;
      ray.setFromCamera(ndc(e), camera);
      const hits = ray.intersectObjects(furnGroups(), true);
      if (!hits.length) return;
      let o: THREE.Object3D | null = hits[0].object;
      while (o && o.userData.furnId == null) o = o.parent;
      if (!o) return;
      const id = o.userData.furnId as string;
      L.select(id);
      const y = o.position.y;
      const p = planeHit(e, y);
      if (!p) return;
      drag = { g: o, off: p.sub(o.position), y, moved: false, id };
      controls.enabled = false;
      renderer.domElement.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (look && e.pointerId === look.id) {
        const w = walk.current;
        w.yaw -= (e.clientX - look.x) * 0.005;
        w.pitch = Math.max(-1.2, Math.min(1.2, w.pitch - (e.clientY - look.y) * 0.005));
        look.x = e.clientX; look.y = e.clientY;
        return;
      }
      if (!drag) return;
      const p = planeHit(e, drag.y);
      if (!p) return;
      p.sub(drag.off);
      drag.g.position.x = Math.round(p.x / 0.05) * 0.05;
      drag.g.position.z = Math.round(p.z / 0.05) * 0.05;
      drag.moved = true;
      if (ctx.current?.marker) ctx.current.marker.update();
    };
    const onUp = (e: PointerEvent) => {
      const L = live.current;
      if (look && e.pointerId === look.id) look = null;
      const click = down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5;
      if (drag) {
        const d = drag;
        drag = null;
        controls.enabled = true;
        if (d.moved) {
          const next = L.items.map((f) => (f.id === d.id ? { ...f, x: +(d.g.position.x - f.w / 2).toFixed(3), y: +(d.g.position.z - f.h / 2).toFixed(3) } : f));
          L.commit(next);
        }
      } else if (click && L.mode === "duzen") {
        // boşa tıklama: seçimi kaldır; tıklanan nokta yeni parçanın yeri olur
        const fz = layoutRef.current.floors.find((f) => f.level === L.level)?.z ?? 0;
        const p = planeHit(e, fz);
        if (p) L.lastClick = { x: p.x, y: p.z };
        L.select(null);
      }
      down = null;
    };
    const cv = renderer.domElement;
    cv.addEventListener("pointerdown", onDown, { capture: true });
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerup", onUp);
    cv.addEventListener("pointercancel", onUp);
    cv.style.touchAction = "none";
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && /INPUT|SELECT|TEXTAREA/.test(t.tagName);
    const onKey = (e: KeyboardEvent) => {
      if (live.current.mode !== "gezi" || isField(e.target)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (e.type === "keydown") { walk.current.keys.add(k); if (k.startsWith("Arrow") || k === " ") e.preventDefault(); }
      else walk.current.keys.delete(k);
    };
    const clearKeys = () => walk.current.keys.clear();
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", clearKeys);

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    ctx.current.resize = () => { renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); resize(); };
    const ro = new ResizeObserver(() => { if (!live.current.script || !tourRef.current) resize(); });
    ro.observe(el);
    resize();
    const xrState = { turned: false, btn: false, head: new THREE.Vector3() };
    /** VR'da yürüme: sol çubuk yürür (bakılan yöne), sağ çubuk 30° döndürür, A / X alt kat, B / Y üst kat */
    const xrStep = (dt: number) => {
      const w = walk.current;
      const session = renderer.xr.getSession();
      let mx = 0, my = 0, tx = 0, up = false, dn = false;
      for (const src of session?.inputSources ?? []) {
        const gp = src.gamepad;
        if (!gp) continue;
        const x = gp.axes[2] ?? gp.axes[0] ?? 0, y = gp.axes[3] ?? gp.axes[1] ?? 0;
        if (src.handedness === "right") tx = x; else { mx = x; my = y; }
        if (gp.buttons[4]?.pressed) dn = true;
        if (gp.buttons[5]?.pressed) up = true;
      }
      if (Math.abs(tx) > 0.7 && !xrState.turned) { w.yaw -= Math.sign(tx) * (Math.PI / 6); xrState.turned = true; }
      else if (Math.abs(tx) < 0.3) xrState.turned = false;
      if ((up || dn) && !xrState.btn) live.current.step(up ? 1 : -1);
      xrState.btn = up || dn;
      const dead = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);
      const fwd = -dead(my), str = dead(mx);
      if (w.world && (fwd || str)) {
        renderer.xr.getCamera().getWorldDirection(xrState.head);
        const yaw = Math.atan2(-xrState.head.x, -xrState.head.z);
        const sp = 1.4 * dt;
        const dx = (-Math.sin(yaw) * fwd + Math.cos(yaw) * str) * sp;
        const dz = (-Math.cos(yaw) * fwd - Math.sin(yaw) * str) * sp;
        const stuck = walkBlocked(w.world, w.x, w.z);
        const ok = (x: number, z: number) => stuck || !walkBlocked(w.world!, x, z);
        if (ok(w.x + dx, w.z + dz)) { w.x += dx; w.z += dz; }
        else if (ok(w.x + dx, w.z)) w.x += dx;
        else if (ok(w.x, w.z + dz)) w.z += dz;
      }
      rig.position.set(w.x, w.floorZ, w.z);
      rig.rotation.set(0, w.yaw, 0);
    };
    const loop = (t: number) => {
      const w = walk.current;
      const L0 = live.current;
      if (L0.script && !renderer.xr.isPresenting) {
        L0.script(t);
        if (ctx.current?.real) composer.render();
        else renderer.render(scene, camera);
        L0.after?.();
        return;
      }
      if (renderer.xr.isPresenting) {
        const dt = Math.min(0.1, w.last ? (t - w.last) / 1000 : 0);
        w.last = t;
        xrStep(dt);
        renderer.render(scene, camera);
        return;
      }
      if (live.current.mode === "gezi" && w.world) {
        const dt = Math.min(0.1, w.last ? (t - w.last) / 1000 : 0);
        w.last = t;
        const K = w.keys;
        const run = K.has("Shift") ? 2.4 : 1;
        let fwd = (K.has("w") || K.has("ArrowUp") ? 1 : 0) - (K.has("s") || K.has("ArrowDown") ? 1 : 0) - w.joy.y;
        let str = (K.has("d") ? 1 : 0) - (K.has("a") ? 1 : 0) + w.joy.x;
        const turn = (K.has("ArrowLeft") || K.has("q") ? 1 : 0) - (K.has("ArrowRight") || K.has("e") ? 1 : 0);
        w.yaw += turn * 1.8 * dt;
        const len = Math.hypot(fwd, str);
        if (len > 1) { fwd /= len; str /= len; }
        const sp = 1.5 * run * dt;
        const dx = (-Math.sin(w.yaw) * fwd + Math.cos(w.yaw) * str) * sp;
        const dz = (-Math.cos(w.yaw) * fwd - Math.sin(w.yaw) * str) * sp;
        if (dx || dz) {
          const stuck = walkBlocked(w.world, w.x, w.z);
          const ok = (x: number, z: number) => stuck || !walkBlocked(w.world!, x, z);
          if (ok(w.x + dx, w.z + dz)) { w.x += dx; w.z += dz; }
          else if (ok(w.x + dx, w.z)) w.x += dx;
          else if (ok(w.x, w.z + dz)) w.z += dz;
        }
        camera.position.set(w.x, w.floorZ + 1.6, w.z);
        camera.rotation.set(w.pitch, w.yaw, 0, "YXZ");
      } else {
        w.last = 0;
        controls.update();
      }
      if (ctx.current?.real) composer.render();
      else renderer.render(scene, camera);
    };
    renderer.setAnimationLoop(loop);
    const onXrStart = () => {
      // gözlükte gölge haritası bir kez çizilir (performans), ekran efektleri kapalı
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      walk.current.last = 0;
      setInXr(true);
    };
    const onXrEnd = () => {
      renderer.shadowMap.autoUpdate = true;
      rig.position.set(0, 0, 0);
      rig.rotation.set(0, 0, 0);
      walk.current.last = 0;
      setInXr(false);
    };
    renderer.xr.addEventListener("sessionstart", onXrStart);
    renderer.xr.addEventListener("sessionend", onXrEnd);
    const xr = (navigator as Navigator & { xr?: { isSessionSupported: (m: string) => Promise<boolean> } }).xr;
    if (xr) xr.isSessionSupported("immersive-vr").then((v) => setXrOk(v), () => setXrOk(false));
    else setXrOk(false);
    return () => {
      renderer.setAnimationLoop(null);
      renderer.xr.removeEventListener("sessionstart", onXrStart);
      renderer.xr.removeEventListener("sessionend", onXrEnd);
      void renderer.xr.getSession()?.end().catch(() => {});
      cv.removeEventListener("pointerdown", onDown, { capture: true });
      cv.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerup", onUp);
      cv.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", clearKeys);
      ro.disconnect();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      ctx.current = null;
    };
  }, []);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  /** Düzenlemeyi projeye yaz (items: o katın tam listesi; null = otomatik yerleşime dön) */
  const commit = (lv: number, next: Furniture[] | null) => {
    if (!onChange) return;
    const fl = layout.floors.find((f) => f.level === lv);
    if (!fl) return;
    const key = furnitureKey(program.blockIndex, lv);
    const all = { ...(program.design?.furniture ?? {}) };
    if (next) all[key] = { sig: roomSig(fl), items: next };
    else delete all[key];
    onChange({ ...program, design: { ...program.design, furniture: all } });
  };
  live.current.mode = mode;
  live.current.level = level;
  live.current.items = items;
  live.current.sel = sel;
  live.current.commit = (next) => commit(level, next);
  live.current.select = setSel;
  live.current.step = (d: number) => {
    const i = layout.floors.findIndex((f) => f.level === level) + d;
    if (i >= 0 && i < layout.floors.length) setLevel(layout.floors[i].level);
  };

  // Gezinti dünyası (kat ya da mobilya değişince)
  useEffect(() => {
    const w = walk.current;
    if (mode !== "gezi") { w.world = null; return; }
    const prev = w.world;
    w.world = walkObstacles(layout, floor, items);
    w.floorZ = floor.z;
    // ilk girişte ya da duvarın içinde kalınca başlangıç noktası
    const pw = pendingWalk.current;
    if (pw) {
      pendingWalk.current = null;
      w.x = pw.x; w.z = pw.z; w.yaw = pw.yaw; w.pitch = pw.pitch;
    } else if (!prev || walkBlocked(w.world, w.x, w.z)) {
      const s = walkSpawn(w.world, floor);
      w.x = s.x; w.z = s.y; w.yaw = s.yaw; w.pitch = -0.05;
    }
  }, [mode, floor, items, layout]);

  // Kamera: gezintide geniş açı, diğerlerinde yörünge
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    c.camera.fov = mode === "gezi" ? 70 : 40;
    c.camera.near = mode === "gezi" ? 0.05 : 0.1;
    c.camera.updateProjectionMatrix();
    c.controls.enabled = mode !== "gezi";
    if (mode === "duzen") {
      // seçili katın üstünden eğik bakış
      const W = layout.W, D = layout.D, r = Math.max(W, D);
      c.camera.position.set(W / 2 + r * 0.25, floor.z + r * 1.05, D / 2 + r * 0.75);
      c.controls.target.set(W / 2, floor.z, D / 2);
      c.camera.up.set(0, 1, 0);
    } else if (mode === "dis") placeOrbit();
    if (mode !== "duzen") setSel(null);
  }, [mode, level]);

  // Kamerayı binaya göre yerleştir (yerleşim değişince)
  useEffect(() => { if (mode === "dis") placeOrbit(); }, [layout.W, layout.D, layout.totalHeight, program.blockIndex, program.blocks?.length, exploded]);
  function placeOrbit() {
    const c = ctx.current;
    if (!c) return;
    let x0 = 0, y0 = 0, x1 = layout.W, y1 = layout.D;
    const z = program.blocks?.length ? zoningCheck(program, layout) : null;
    if (z?.blocks) {
      x0 = Math.min(...z.blocks.map((b) => b.x)) - z.building.x; x1 = Math.max(...z.blocks.map((b) => b.x + b.L.W)) - z.building.x;
      y0 = Math.min(...z.blocks.map((b) => b.y)) - z.building.y; y1 = Math.max(...z.blocks.map((b) => b.y + b.L.D)) - z.building.y;
    }
    const W = x1 - x0, D = y1 - y0;
    const H = layout.totalHeight + layout.roofHeight + (exploded ? layout.floors.length * explodeGap : 0);
    const r = Math.max(W, D, H) * (z?.blocks ? 1.05 : 1.35) * (exploded ? 1.2 : 1);
    c.camera.position.set(x0 + W / 2 + r * 0.75, H * 0.9 + r * 0.45, y0 - r * 0.85);
    c.controls.target.set(x0 + W / 2, H * 0.35, y0 + D / 2);
  }

  // ---------------------------------------------------------------- SUNUM TURU VE TANITIM VİDEOSU
  const stops = useMemo(() => tourStops(layout, 1.6), [layout]);
  const progressBar = useRef<HTMLDivElement>(null);

  /** Bir durağa git: dış duraklarda kamera süzülür, oda duraklarında gezintiye geçilir. */
  const goStop = (st: TourStop) => {
    const c = ctx.current;
    if (!c || tour) return;
    if (st.kind === "room") {
      const [px, py, pz] = st.pose.pos, [tx, ty, tz] = st.pose.target;
      const v = { x: px, z: pz, yaw: Math.atan2(-(tx - px), -(tz - pz)), pitch: Math.atan2(ty - py, Math.hypot(tx - px, tz - pz)) };
      if (mode === "gezi" && level === st.level && walk.current.world) Object.assign(walk.current, v);
      else { pendingWalk.current = v; setMode("gezi"); setLevel(st.level!); }
      return;
    }
    const from: CamPose = { pos: c.camera.position.toArray() as [number, number, number], target: c.controls.target.toArray() as [number, number, number], fov: c.camera.fov };
    if (mode !== "dis") { from.target = [layout.W / 2, layout.H, layout.D / 2]; setMode("dis"); }
    let t0 = 0;
    live.current.script = (t) => {
      if (!t0) t0 = t;
      const u = Math.min(1, (t - t0) / 1100), e = u * u * (3 - 2 * u);
      const m = (a: number[], b: number[]) => a.map((v, i) => v + (b[i] - v) * e) as [number, number, number];
      setPose(c, { pos: m(from.pos, st.pose.pos), target: m(from.target, st.pose.target), fov: from.fov + (st.pose.fov - from.fov) * e });
      if (u >= 1) { live.current.script = null; c.controls.target.set(...st.pose.target); c.controls.update(); }
    };
  };

  /** Sunum turunu oynat (record verilirse aynı turu MP4 / WebM olarak kaydet). */
  const runTour = async (record: { w: number; h: number } | null) => {
    const c = ctx.current;
    if (!c || tour || c.renderer.xr.isPresenting) return;
    const mime = record ? pickMime() : "";
    if (record && !mime) { alert("Bu tarayıcı video kaydını desteklemiyor. Planhane masaüstü uygulamasında ya da Chrome / Edge'de deneyin."); return; }
    tourRef.current = { cancel: false };
    setMode("dis");
    setTour({ kind: record ? "record" : "play", progress: 0 });
    // mobilyalı model kurulsun
    await new Promise((r) => setTimeout(r, 500));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const cv = c.renderer.domElement;
    let W = cv.width, H = cv.height;
    if (record) {
      c.renderer.setPixelRatio(1);
      c.renderer.setSize(record.w, record.h, false);
      c.composer.setPixelRatio(1);
      c.composer.setSize(record.w, record.h);
      W = record.w; H = record.h;
    }
    c.camera.aspect = W / H;
    c.camera.updateProjectionMatrix();
    const shots = videoShots(layout, program, W / H, credits);
    const total = shotsDuration(shots);
    let g2: CanvasRenderingContext2D | null = null, rec: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    if (record) {
      const comp = document.createElement("canvas");
      comp.width = W; comp.height = H;
      g2 = comp.getContext("2d");
      recPreview.current?.replaceChildren(comp);
      rec = new MediaRecorder(comp.captureStream(30), { mimeType: mime, videoBitsPerSecond: 12_000_000 });
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.start(500);
    }
    let t0 = 0, cur = -1, amb: Ambience | null = null, inside: boolean | null = null;
    let frame: { sh: Shot; local: number } | null = null;
    const finished = await new Promise<boolean>((resolve) => {
      live.current.script = (t) => {
        if (!t0) t0 = t;
        const el = (t - t0) / 1000;
        const at = shotAt(shots, el);
        if (!at || tourRef.current?.cancel) { live.current.script = null; live.current.after = null; resolve(!at); return; }
        const sh = shots[at.i];
        if (at.i !== cur) {
          cur = at.i;
          setTour((x) => x && { ...x, caption: { title: sh.title, sub: sh.sub, key: sh.id } });
        }
        if (progressBar.current) progressBar.current.style.width = `${Math.min(100, (el / total) * 100).toFixed(1)}%`;
        if (sh.ambience !== amb || sh.inside !== inside) { amb = sh.ambience; inside = sh.inside; applyAmbience(c, amb, inside, layout); }
        setPose(c, sh.pose(at.u));
        frame = { sh, local: at.local };
      };
      live.current.after = g2 ? () => {
        g2!.drawImage(c.renderer.domElement, 0, 0, W, H);
        if (frame) drawCaption(g2!, W, H, frame.sh, frame.local, shots[0] === frame.sh || shots[shots.length - 1] === frame.sh, credits[0] || "Planhane");
      } : null;
    });
    let blob: Blob | null = null;
    if (rec) {
      await new Promise<void>((r) => { rec!.onstop = () => r(); rec!.stop(); });
      blob = new Blob(chunks, { type: mime.split(";")[0] });
    }
    tourRef.current = null;
    setTour(null);
    c.resize();
    c.camera.fov = 40;
    c.camera.updateProjectionMatrix();
    placeOrbit();
    if (blob && finished) await saveOutput(`${program.projectName}-tanitim-videosu`, mime.startsWith("video/mp4") ? "mp4" : "webm", blob);
  };

  /** Render'lı tanıtım videosu: her çekimin ilk / son karesi alınır, Planhane fotogerçekçi kliplere çevirir,
   *  klipler yazılarla birleştirilip MP4 kaydedilir. */
  const runRenderedVideo = async (size: { w: number; h: number }) => {
    const c = ctx.current;
    if (!c || tour || c.renderer.xr.isPresenting) return;
    const mime = pickMime();
    if (!mime) { alert("Bu tarayıcı video kaydını desteklemiyor. Planhane masaüstü uygulamasında ya da Chrome / Edge'de deneyin."); return; }
    const aspect = size.w > size.h ? "16:9" : size.w < size.h ? "9:16" : "1:1";
    // Kareler modele en uzun kenarı 1280 px gider
    const k = 1280 / Math.max(size.w, size.h);
    const kw = Math.round(size.w * k), kh = Math.round(size.h * k);
    const all = videoShots(layout, program, size.w / size.h, credits);
    const rooms = all.filter((x) => x.inside).slice(0, 2);
    const shots = all.filter((x) => !x.inside && x.id !== "gece").flatMap((x) => (x.id === "bahce" ? [x, ...rooms] : [x])).slice(0, MAX_VIDEO_SHOTS);
    tourRef.current = { cancel: false };
    setMode("dis");
    setTour({ kind: "keys", progress: 0 });
    await new Promise((r) => setTimeout(r, 500));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    c.renderer.setPixelRatio(1);
    c.renderer.setSize(kw, kh, false);
    c.composer.setPixelRatio(1);
    c.composer.setSize(kw, kh);
    c.camera.aspect = kw / kh;
    c.camera.updateProjectionMatrix();
    const grab = (pose: CamPose, amb: Ambience, inside: boolean) => new Promise<string>((resolve) => {
      let n = 0;
      applyAmbience(c, amb, inside, layout);
      live.current.script = () => { setPose(c, pose); };
      live.current.after = () => {
        if (++n < 3) return; // gölge ve ışık otursun
        live.current.script = null; live.current.after = null;
        resolve(c.renderer.domElement.toDataURL("image/jpeg", 0.9));
      };
    });
    const req: VideoShotReq[] = [];
    for (const sh of shots) {
      if (tourRef.current?.cancel) break;
      setTour((x) => x && { ...x, caption: { title: sh.title, key: sh.id } });
      const start = await grab(sh.pose(0.02), sh.ambience, sh.inside);
      const end = await grab(sh.pose(0.98), sh.ambience, sh.inside);
      let room: VideoShotReq["room"];
      if (sh.inside) {
        const m = /^oda-(-?\d+)-(.+)$/.exec(sh.id);
        const r = m ? layout.floors.find((f) => f.level === Number(m[1]))?.rooms.find((x) => x.id === m[2]) : undefined;
        room = { name: r ? ROOM_EN[r.type] ?? "room" : "room", type: r?.type ?? "", area: r ? r.rect.w * r.rect.h : undefined };
      }
      req.push({ id: sh.id, dur: sh.dur, inside: sh.inside, ambience: sh.ambience, start, end, room, move: SHOT_MOVE[sh.id.startsWith("oda-") ? "oda" : sh.id] });
    }
    const cancelled = !!tourRef.current?.cancel;
    tourRef.current = null;
    setTour(null);
    c.resize();
    c.camera.fov = 40;
    c.camera.updateProjectionMatrix();
    placeOrbit();
    if (cancelled || !req.length) return;

    const ac = new AbortController();
    vAbort.current = ac;
    setVJob({ stage: "Planhane videoyu hazırlıyor…", started: Date.now() });
    try {
      const out = await callRenderVideo(
        { program, aspect, shots: req, refs: refImages.slice(0, 1), interiorStyle: interiorStyle(styleId).en },
        { signal: ac.signal, onStatus: (st) => setVJob((v) => v && { ...v, stage: st }) },
      );
      setVJob((v) => v && { ...v, stage: "Çekimler birleştiriliyor…", compose: true });
      const blob = await composeClips(out.clips.map((cl) => ({ data: cl.data, shot: shots.find((x) => x.id === cl.id) ?? shots[0] })), size, mime, credits[0] || "Planhane", recPreview, ac.signal);
      if (blob) await saveOutput(`${program.projectName}-tanitim-videosu-render`, mime.startsWith("video/mp4") ? "mp4" : "webm", blob);
      setVJob(null);
    } catch (e) {
      if ((e as Error).name === "AbortError") { setVJob(null); return; }
      setVJob((v) => ({ started: v?.started ?? Date.now(), stage: "", error: (e as Error).message }));
    } finally {
      vAbort.current = null;
    }
  };

  // Gezintide konum: mini plan ve oda kartı
  useEffect(() => {
    if (mode !== "gezi") { setPos(null); return; }
    const id = setInterval(() => { const w = walk.current; setPos((p) => (p && Math.abs(p.x - w.x) < 0.02 && Math.abs(p.z - w.z) < 0.02 && Math.abs(p.yaw - w.yaw) < 0.02 ? p : { x: w.x, z: w.z, yaw: w.yaw })); }, 150);
    return () => clearInterval(id);
  }, [mode]);
  const here = pos ? floor.rooms.find((r) => !r.void && pos.x >= r.rect.x && pos.x <= r.rect.x + r.rect.w && pos.z >= r.rect.y && pos.z <= r.rect.y + r.rect.h) ?? null : null;
  const mini = useMemo(() => (mode === "gezi" ? { svg: planSVG(layout, floor, program, { thumb: true }), fr: planFrame(layout, floor) } : null), [mode, layout, floor, program]);

  /** Görünüm moduna göre model seçenekleri */
  const eff: ModelOptions =
    tour ? { ...opts, realistic: true, maxLevel: null, cutaway: false, showRoof: true, furniture: true, interiorStyle: styleId, lights: true }
    : mode === "duzen" ? { ...opts, maxLevel: level, cutaway: true, showRoof: false, interiorStyle: styleId }
    : mode === "gezi" ? { ...opts, maxLevel: null, cutaway: false, showRoof: true, furniture: true, interiorStyle: styleId, lights: true }
    : { ...opts, interiorStyle: styleId, layers, explode: exploded ? explodeGap : 0 };

  // Modeli yeniden kur
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    if (c.model) {
      c.scene.remove(c.model);
      c.model.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    const z = zoningCheck(program, layout);
    const ground = layout.floors.find((f) => f.z >= 0) ?? layout.floors[0];
    const ent = ground.openings.find((o) => o.kind === "entrance" && o.width < 2);
    const entranceX = ent ? (ent.orient === "h" ? ent.center : ent.line) : undefined;
    const others = (z.blocks ?? []).filter((b) => b.index !== (program.blockIndex ?? 0));
    const avoid = others.map((b) => ({ x: b.x - z.building.x, y: b.y - z.building.y, w: b.L.W, d: b.L.D }));
    const sp = sitePool(program, layout, z);
    const pool = sp ? { x: sp.x - z.building.x, y: sp.y - z.building.y, w: sp.w, h: sp.h } : null;
    // açık otopark: vaziyet planındaki park yerleri 3D'de de (zemin, çizgi, otomobil)
    const parking = z.blocks ? [] : parkingStalls(program, layout, z).map((q) => ({ ...q, x: q.x - z.building.x, y: q.y - z.building.y }));
    const model = buildModel(layout, { ...eff, materials: program.materials, facade: program.facade, entranceX, avoid, pool, parking }, { width: program.site.width, depth: program.site.depth, offsetX: z.building.x, offsetY: z.building.y });
    // çok bloklu: diğer bloklar da arsada
    for (const b of others) {
      const m = buildModel(b.L, { ...eff, furniture: false, materials: program.materials, facade: program.facade });
      m.name = b.name;
      m.position.set(b.x - z.building.x, 0, b.y - z.building.y);
      model.add(m);
    }
    // imar zarfı (katman): yapı yaklaşma sınırı Hmax'a (yoksa kat adedi × 3 m'ye) kadar
    if (!tour && layers.imar && z.parcel && z.envelope) {
      const zn = program.zoning;
      const kp = z.kot?.kotPoint ?? 0;
      const top = zn?.hmax ? kp + zn.hmax : zn?.maxFloors ? kp + zn.maxFloors * 3 + 0.5 : layout.totalHeight + 1;
      model.add(zoningEnvelope3D(z.parcel.poly, z.envelope, z.building.x, z.building.y, siteLevels(layout).lot, top));
    }
    c.scene.add(model);
    c.model = model;
    // görünüm modu
    const real = !!eff.realistic;
    c.real = real;
    c.renderer.toneMapping = real ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    c.renderer.toneMappingExposure = real ? 0.68 : 1;
    c.scene.environmentIntensity = real ? 0.18 : 0.55;
    c.scene.environment = real ? c.envReal : null;
    c.scene.background = real ? null : new THREE.Color(0xeef2f5);
    c.scene.fog = real && !exploded ? new THREE.Fog(FOG.gunduz, 45, 320) : null;
    setGlassEnv(real ? c.envReal : null, 0.55);
    setGlassInside(mode === "gezi");
    c.bloom.enabled = false;
    c.porch.intensity = 0;
    // gölge kamerası arsayı kapsasın (büyük sitelerde gölge kesilmesin), küçük arsada keskin kalsın
    const span = Math.max(layout.W, layout.D, program.site?.width ?? 0, program.site?.depth ?? 0) / 2 + 12;
    Object.assign(c.sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span });
    c.sun.shadow.camera.updateProjectionMatrix();
    {
      const ent2 = ground.openings.find((o) => o.kind === "entrance" && o.width < 2 && o.orient === "h");
      c.porch.position.set(ent2 ? ent2.center : layout.W / 2, ground.z + 2.4, ent2 && ent2.line > layout.D / 2 ? layout.D + 1.2 : -1.2);
    }
    if (real && !c.sky.parent) c.scene.add(c.sky);
    if (!real && c.sky.parent) c.scene.remove(c.sky);
    c.hemi.intensity = real ? 0.1 : 1.1;
    c.sun.intensity = real ? 5 : 2.0;
    const fixed = c.sun.userData.dir as THREE.Vector3;
    const dir = sun.on ? new THREE.Vector3(...sunVector(sun.month, sun.hour, sun.facing)) : real ? fixed : new THREE.Vector3(-0.45, 0.75, -0.55).normalize();
    const center = new THREE.Vector3(layout.W / 2, 0, layout.D / 2);
    c.sun.position.copy(center).addScaledVector(dir, 60);
    c.sun.target.position.copy(center);
    c.sky.material.uniforms.sunPosition.value.copy(sun.on ? dir : fixed);
    // iç mekânda dolgu ışığı: gölgedeki odalar kararmasın
    c.fill.intensity = mode === "gezi" ? (real ? 1.6 : 0.7) : mode === "duzen" ? (real ? 0.6 : 0.3) : 0;
    if (mode === "gezi") c.hemi.intensity = real ? 0.5 : 1.3;
    setGlassGlow(0);
    if (real && !sun.on && !tour) applyAmbience(c, ambience, mode === "gezi", layout);
  }, [layout, opts, program, sun, mode, level, exploded, layers, ambience, !!tour]);

  // Seçili mobilyanın çerçevesi
  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    if (c.marker) { c.scene.remove(c.marker); c.marker.dispose(); c.marker = null; }
    if (mode !== "duzen" || !sel || !c.model) return;
    let g: THREE.Object3D | null = null;
    c.model.traverse((o) => { if (o.userData.furnId === sel && o.parent?.userData.level === level) g = o; });
    if (!g) return;
    c.marker = new THREE.BoxHelper(g, 0xf59e0b);
    c.scene.add(c.marker);
  });

  const editItems = (fn: (list: Furniture[]) => Furniture[]) => commit(level, fn(items));
  const rotateSel = () => selItem && editItems((l) => l.map((f) => (f.id === sel ? rotateFurniture(f) : f)));
  const deleteSel = () => { if (selItem) { editItems((l) => l.filter((f) => f.id !== sel)); setSel(null); } };
  const duplicateSel = () => {
    if (!selItem) return;
    const n = { ...selItem, id: newFurniture(selItem.kind, 0, 0).id, x: selItem.x + 0.3, y: selItem.y + 0.3 };
    editItems((l) => [...l, n]);
    setSel(n.id!);
  };
  const addKind = (kind: FurnitureKind) => {
    // son tıklanan nokta; yoksa kattaki en büyük odanın ortası
    let p = live.current.lastClick;
    if (!p || !floor.rooms.some((r) => p!.x > r.rect.x && p!.x < r.rect.x + r.rect.w && p!.y > r.rect.y && p!.y < r.rect.y + r.rect.h)) {
      const r = [...floor.rooms].filter((q) => !q.void && q.band !== "hall").sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h)[0];
      p = r ? { x: r.rect.x + r.rect.w / 2, y: r.rect.y + r.rect.h / 2 } : { x: layout.W / 2, y: layout.D / 2 };
    }
    const n = newFurniture(kind, p.x, p.y);
    editItems((l) => [...l, n]);
    setSel(n.id!);
  };
  // Düzenleme kısayolları
  useEffect(() => {
    if (mode !== "duzen") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === "r" || e.key === "R") rotateSel();
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSel(); }
      if (e.key === "Escape") setSel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** Gezintide kat değiştir: aynı noktada kal, olmazsa o katın başlangıcı */
  const goLevel = (lv: number) => { setLevel(lv); };
  const goRoom = (id: string) => {
    const r = floor.rooms.find((q) => q.id === id);
    const w = walk.current;
    if (!r || !w.world) return;
    const p = freeNear(w.world, r.rect.x + r.rect.w / 2, r.rect.y + r.rect.h / 2);
    if (p) { w.x = p.x; w.z = p.y; }
  };

  /** "VR'da gez": gezinti moduna geçer ve gözlükte sürükleyici oturum açar (kullanıcı tıklamasıyla çağrılmalı) */
  const enterVR = async () => {
    const c = ctx.current;
    const xr = (navigator as Navigator & { xr?: { requestSession: (m: string, o: object) => Promise<XRSession> } }).xr;
    if (!c || !xr || !xrOk) {
      alert("Bu cihazda sanal gerçeklik desteklenmiyor.\n\nProjeyi gözlükle gezmek için Meta Quest gözlüğün kendi tarayıcısında bu sayfayı (ya da müşteri paylaşım linkini) açın ve 3D Model sekmesinde \"VR'da gez\" düğmesine basın.");
      return;
    }
    if (c.renderer.xr.isPresenting) { await c.renderer.xr.getSession()?.end(); return; }
    setMode("gezi");
    try {
      const session = await xr.requestSession("immersive-vr", { optionalFeatures: ["local-floor", "bounded-floor"] });
      await c.renderer.xr.setSession(session);
    } catch (err) {
      alert("VR oturumu açılamadı: " + String(err));
    }
  };

  const exportGLB = () => {
    const c = ctx.current;
    if (!c?.model) return;
    new GLTFExporter().parse(
      c.model,
      (res) => saveOutput(`${program.projectName}-3d`, "glb", res as ArrayBuffer),
      (err) => alert("GLB dışa aktarılamadı: " + String(err)),
      { binary: true },
    );
  };
  const exportPNG = () => {
    const c = ctx.current;
    if (!c) return;
    if (c.real) c.composer.render();
    else c.renderer.render(c.scene, c.camera);
    c.renderer.domElement.toBlob((b) => b && saveOutput(`${program.projectName}-3d`, "png", b));
  };

  /** Render için şu anki görünümün JPEG'i (en uzun kenar 2048 px) ve kamera bilgisi.
   *  aspect verilirse görünüm o orana ortadan kırpılır; "auto" görünüme en yakın orandır. */
  const capture = (aspect = "auto", modelId?: string): RenderCapture | null => {
    const c = ctx.current;
    if (!c) return null;
    if (c.real) c.composer.render();
    else c.renderer.render(c.scene, c.camera);
    const src = c.renderer.domElement;
    const a = aspect === "auto" ? nearestAspect(src.width, src.height, modelId) : aspect;
    const want = aspectValue(a);
    // ortadan kırp: kadraj oranı = istenen oran
    let sw = src.width, sh = src.height;
    if (sw / sh > want) sw = Math.round(sh * want); else sh = Math.round(sw / want);
    const sx = (src.width - sw) / 2, sy = (src.height - sh) / 2;
    const k = Math.min(1, 2048 / Math.max(sw, sh));
    const cv = document.createElement("canvas");
    cv.width = Math.round(sw * k);
    cv.height = Math.round(sh * k);
    cv.getContext("2d")!.drawImage(src, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    // kırpılmış kadrajda NDC → 0..1 dönüşümü
    const fx = sw / src.width, fy = sh / src.height;
    const toFrame = (v: THREE.Vector3) => ({ x: (v.x / fx + 1) / 2, y: (1 - v.y / fy) / 2 });
    const cam = c.camera;
    const H = layout.totalHeight + layout.roofHeight;
    const box = c.model ? new THREE.Box3().setFromObject(c.model) : new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(layout.W, H, layout.D));
    // peyzaj/arsa yerine binanın kendisi: yerleşimin kutusu (çok blokta tüm bloklar modelde)
    const bx0 = 0, bx1 = layout.W, bz0 = 0, bz1 = layout.D;
    const corners: THREE.Vector3[] = [];
    for (const x of [bx0, bx1]) for (const y of [0, H]) for (const z of [bz0, bz1]) corners.push(new THREE.Vector3(x, y, z));
    const pts = corners.map((v) => toFrame(v.clone().project(cam)));
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const frame = { x0: clamp(Math.min(...pts.map((p) => p.x))), x1: clamp(Math.max(...pts.map((p) => p.x))), y0: clamp(Math.min(...pts.map((p) => p.y))), y1: clamp(Math.max(...pts.map((p) => p.y))) };
    // görünen cepheler: yüz merkezinden kameraya doğrultu yüz normaliyle aynı yöndeyse görünür. Ön cephe sokak tarafı (-z).
    const cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2, my = H / 2;
    const faces = [
      { n: new THREE.Vector3(0, 0, -1), p: new THREE.Vector3(cx, my, bz0), side: "front" },
      { n: new THREE.Vector3(0, 0, 1), p: new THREE.Vector3(cx, my, bz1), side: "rear" },
      { n: new THREE.Vector3(1, 0, 0), p: new THREE.Vector3(bx1, my, cz), side: "x1" },
      { n: new THREE.Vector3(-1, 0, 0), p: new THREE.Vector3(bx0, my, cz), side: "x0" },
    ];
    // önden bakan kişiye göre sol/sağ: kamera -z'den +z'ye bakarken sağ taraf -x'tir
    const sideName = (s: string): "front" | "rear" | "left" | "right" => (s === "x1" ? "left" : s === "x0" ? "right" : (s as "front" | "rear"));
    const facades = faces
      .map((f) => ({ f, dot: cam.position.clone().sub(f.p).normalize().dot(f.n) }))
      .filter((x) => x.dot > 0.12)
      .sort((a, b) => b.dot - a.dot)
      .map(({ f }) => {
        const x = toFrame(f.p.clone().project(cam)).x;
        return { name: sideName(f.side), where: (x < 0.4 ? "left" : x > 0.6 ? "right" : "centre") as "left" | "centre" | "right" };
      });
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const vfov = (cam.fov * Math.PI) / 180;
    const camera: CameraInfo = {
      height: Math.max(0, cam.position.y - Math.max(0, box.min.y)),
      distance: Math.hypot(cam.position.x - cx, cam.position.z - cz),
      pitch: (-Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180) / Math.PI,
      // 35 mm eşdeğeri: kırpılmış kadrajın köşegen açısına göre (43,3 mm köşegen)
      focal: 43.27 / (2 * Math.tan(vfov / 2) * fy * Math.hypot(1, want)),
      buildingHeight: H,
      facades,
      frame,
    };
    if (mode === "gezi") {
      // içeriden görünüm: kameranın bulunduğu oda ve odadaki mobilyalar
      const w = walk.current;
      const room = floor.rooms.find((r) => !r.void && w.x >= r.rect.x && w.x <= r.rect.x + r.rect.w && w.z >= r.rect.y && w.z <= r.rect.y + r.rect.h);
      const inRoom = room ? items.filter((f) => { const cx = f.x + f.w / 2, cy = f.y + f.h / 2; return cx >= room.rect.x && cx <= room.rect.x + room.rect.w && cy >= room.rect.y && cy <= room.rect.y + room.rect.h; }) : [];
      const names = [...new Set(inRoom.map((f) => FURN_EN[f.kind] ?? f.kind))];
      camera.height = Math.max(0, cam.position.y - floor.z);
      camera.distance = 0;
      camera.facades = [];
      camera.interior = { room: room ? ROOM_EN[room.type] ?? "room" : "room", roomType: room?.type ?? "", style: interiorStyle(styleId).en, furniture: names, area: room ? room.rect.w * room.rect.h : undefined };
    }
    return { image: cv.toDataURL("image/jpeg", 0.92), camera, aspect: a };
  };

  const levels = layout.floors.map((f) => f.level);
  const groups = [...new Set(FURNITURE_CATALOG.map((c) => c.group))];
  const li = layout.floors.findIndex((f) => f.level === level);
  const MODES: [Mode, string, string][] = [
    ["dis", "Dış görünüm", "Binanın çevresinde döndür"],
    ...(canEdit ? [["duzen", "İç mekân", "Mobilyaları gör, ekle, taşı, döndür, sil"] as [Mode, string, string]] : []),
    ["gezi", "İçeride gez", "Birinci şahıs gezinti (W A S D / ok tuşları, dokunmatikte sol alttaki çubuk)"],
  ];
  return (
    <div className={`three-wrap mode-${mode}`}>
      <div className="toolbar">
        <div className="seg" role="tablist">
          {MODES.map(([m, label, title]) => (
            <button key={m} role="tab" aria-selected={mode === m} className={`seg-btn ${mode === m ? "on" : ""}`} title={title} onClick={() => setMode(m)}>{label}</button>
          ))}
        </div>
        {mode !== "dis" && layout.floors.length > 1 && (
          <label>Kat
            <select value={level} onChange={(e) => (mode === "gezi" ? goLevel(Number(e.target.value)) : setLevel(Number(e.target.value)))}>
              {layout.floors.map((f) => <option key={f.level} value={f.level}>{f.name}</option>)}
            </select>
          </label>
        )}
        {mode === "gezi" && (
          <>
            <label>Odaya git
              <select value="" onChange={(e) => goRoom(e.target.value)}>
                <option value="">Seç…</option>
                {floor.rooms.filter((r) => !r.void && r.type !== "merdiven").map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            {li > 0 && <button className="btn ghost small" onClick={() => goLevel(layout.floors[li - 1].level)}>▼ Alt kat</button>}
            {li < layout.floors.length - 1 && <button className="btn ghost small" onClick={() => goLevel(layout.floors[li + 1].level)}>▲ Üst kat</button>}
          </>
        )}
        {mode !== "dis" && (
          <label title="Mobilya, iç duvar ve döşeme renk / malzeme paleti">İç mekân üslubu
            <select value={styleId} disabled={!canEdit} onChange={(e) => onChange?.({ ...program, design: { ...program.design, interiorStyle: e.target.value } })}>
              {INTERIOR_STYLES.map((st) => <option key={st.id} value={st.id} title={st.hint}>{st.name}</option>)}
            </select>
          </label>
        )}
        {mode === "duzen" && !panel && <button className="btn ghost small" onClick={() => setPanel(true)}>Denetim · aydınlatma · akıllı ev</button>}
        {mode === "duzen" && (
          <>
            <label>Ekle
              <select value="" onChange={(e) => e.target.value && addKind(e.target.value as FurnitureKind)}>
                <option value="">Mobilya seç…</option>
                {groups.map((g) => (
                  <optgroup key={g} label={g}>
                    {FURNITURE_CATALOG.filter((c) => c.group === g).map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            {selItem ? (
              <>
                <span className="sel-name">{furnitureLabel(selItem.kind)} · {selItem.w.toFixed(2)}×{selItem.h.toFixed(2)} m</span>
                <button className="btn ghost small" onClick={rotateSel} title="R">⟳ Döndür</button>
                <button className="btn ghost small" onClick={duplicateSel}>Çoğalt</button>
                <button className="btn ghost small danger" onClick={deleteSel} title="Delete">Sil</button>
              </>
            ) : <span className="muted small">Bir mobilyaya dokunun: seçilir, sürükleyerek taşınır</span>}
            {floor.furniture && <button className="btn ghost small" onClick={() => { if (confirm("Bu kattaki elle yapılan mobilya düzenlemesi silinsin, otomatik yerleşime dönülsün mü?")) { setSel(null); commit(level, null); } }}>Otomatik yerleşime dön</button>}
          </>
        )}
        {mode === "dis" && <>
        <label>
          Görünen katlar
          <select
            value={opts.maxLevel ?? "all"}
            onChange={(e) => setOpts({ ...opts, maxLevel: e.target.value === "all" ? null : Number(e.target.value) })}
          >
            <option value="all">Tümü</option>
            {levels.map((l, i) => (
              <option key={l} value={l}>
                {layout.floors[i].name} ve altı
              </option>
            ))}
          </select>
        </label>
        <label className="check" title="Katları havada ayırır: taşıyıcı, tesisat, döşeme ve mobilya birlikte görünür">
          <input type="checkbox" checked={exploded} onChange={(e) => {
            const on = e.target.checked;
            setExploded(on);
            if (on) { setOpts({ ...opts, cutaway: true, showRoof: true }); setLayers({ ...layers, tasiyici: true, tesisat: true }); }
            else { setOpts({ ...opts, cutaway: false }); setLayers({ ...layers, tasiyici: false, tesisat: false }); }
          }} /> Ayrık görünüm
        </label>
        <details className="layers-pop">
          <summary>Katmanlar</summary>
          <div className="layers-list">
            {LAYERS.map((l) => (
              <label key={l.id} className="check">
                <input type="checkbox" checked={layers[l.id]} onChange={(e) => setLayers({ ...layers, [l.id]: e.target.checked })} />
                <i style={{ background: l.color }} /> {l.label}
              </label>
            ))}
          </div>
        </details>
        <label className="check" title="Dokulu malzeme, gökyüzü, gölge ve peyzaj">
          <input type="checkbox" checked={!!opts.realistic} onChange={(e) => setOpts({ ...opts, realistic: e.target.checked })} /> Gerçekçi görünüm
        </label>
        <label className="check">
          <input type="checkbox" checked={opts.showRoof} onChange={(e) => setOpts({ ...opts, showRoof: e.target.checked })} /> Çatı
        </label>
        <label className="check">
          <input type="checkbox" checked={opts.cutaway} onChange={(e) => setOpts({ ...opts, cutaway: e.target.checked, showRoof: e.target.checked ? false : opts.showRoof })} /> Maket kesiti (içini göster)
        </label>
        <label className="check" title="Arsanın yönüne, aya ve saate göre gerçek güneş açısı ve gölgeler (39° enlem)">
          <input type="checkbox" checked={sun.on} onChange={(e) => setSun({ ...sun, on: e.target.checked })} /> Güneş çalışması
        </label>
        {sun.on && (
          <>
            <label>Bahçe cephesi
              <select value={sun.facing} onChange={(e) => setSun({ ...sun, facing: e.target.value as Facing })}>
                {(Object.keys(FACING_NAMES) as Facing[]).map((k) => <option key={k} value={k}>{FACING_NAMES[k]}</option>)}
              </select>
            </label>
            <label>Ay
              <select value={sun.month} onChange={(e) => setSun({ ...sun, month: Number(e.target.value) })}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </label>
            <label>Saat {String(Math.floor(sun.hour)).padStart(2, "0")}:{sun.hour % 1 ? "30" : "00"}
              <input type="range" min={6} max={19} step={0.5} value={sun.hour} onChange={(e) => setSun({ ...sun, hour: Number(e.target.value) })} />
            </label>
            <span className="muted small">Güneş yüksekliği {Math.max(0, sunAngles(sun.month, sun.hour).altitude).toFixed(0)}°</span>
          </>
        )}
        {opts.realistic && !sun.on && (
          <div className="seg amb" role="tablist" title="Işık atmosferi">
            {(Object.keys(AMBIENCE_NAMES) as Ambience[]).map((a) => (
              <button key={a} role="tab" aria-selected={ambience === a} className={`seg-btn ${ambience === a ? "on" : ""}`} onClick={() => setAmbienceState(a)}>{a === "gunduz" ? "☀" : a === "gunbatimi" ? "🌅" : "🌙"} {AMBIENCE_NAMES[a]}</button>
            ))}
          </div>
        )}
        </>}
        <span className="spacer" />
        <button className="btn ghost" disabled={!!tour} onClick={() => void runTour(null)} title="Havadan, ön ve bahçe cephesi, odalar, gün batımı ve gece: otomatik kamera turu">▶ Sunum turu</button>
        {!viewer && <button className="btn" disabled={!!tour} onClick={() => setRecAsk(true)} title="Sunum turunu MP4 video olarak kaydet: Instagram, WhatsApp, müşteri sunumu">🎬 Tanıtım videosu</button>}
        {mode === "dis" && !summary && <button className="btn ghost small" onClick={() => setSummary(true)}>Proje özeti</button>}
        <button className={`btn ${inXr ? "primary" : "ghost"}`} onClick={() => void enterVR()} title={xrOk ? "Sanal gerçeklik gözlüğüyle (Meta Quest) projenin içinde gez" : "Meta Quest gözlüğün tarayıcısında açıldığında çalışır"}>
          {inXr ? "VR'dan çık" : "🥽 VR'da gez"}
        </button>
{!viewer && <>
        <button className="btn primary" onClick={() => { if (!opts.realistic) setOpts({ ...opts, realistic: true }); setTimeout(() => setRendering(true), 50); }} title="Bu açıdan Higgsfield ile fotoğraf gerçekliğinde görsel">✦ Gerçekçi render</button>
        <button className="btn ghost" onClick={exportPNG}>PNG</button>
        <button className="btn ghost" onClick={exportGLB}>GLB (3D model)</button>
        </>}
      </div>
      <div className="three-stage">
        <div ref={host} className="three-host" />
        {mode === "dis" && summary && !tour && <ModelSummary layout={layout} program={program} audit={audit} showCost={!viewer} onClose={() => setSummary(false)} />}
        {!tour && mode !== "duzen" && !inXr && (
          <div className="stops" role="toolbar" aria-label="Duraklar">
            {stops.map((st) => (
              <button key={st.id} className={`stop ${st.kind} ${mode === "gezi" && here && st.roomId === here.id && st.level === level ? "on" : ""}`} onClick={() => goStop(st)} title={st.kind === "room" ? `${st.label} · ${st.area?.toFixed(1)} m² · içeri gir` : st.label}>
                {st.kind === "room" ? "⌂ " : ""}{st.label}{st.area ? <small> {st.area.toFixed(0)} m²</small> : null}
              </button>
            ))}
          </div>
        )}
        {mode === "gezi" && mini && pos && !tour && (
          <div className="minimap" title="Mini plan: dokunduğunuz yere gidin">
            <div className="minimap-plan" dangerouslySetInnerHTML={{ __html: mini.svg }} />
            {(() => {
              const fr = mini.fr;
              const outDepth = fr.outDepth, outFront = fr.outFront;
              const vb = [fr.X(0) - 10, fr.Y(layout.D + outDepth) - 10, layout.W * fr.S + 20, (layout.D + outDepth + outFront) * fr.S + 20];
              const px = fr.X(pos.x), py = fr.Y(pos.z);
              const fx = -Math.sin(pos.yaw), fz = -Math.cos(pos.yaw);
              const a = 0.55, L1 = 2.2 * fr.S;
              const dirAt = (da: number) => { const c = Math.cos(da), s2 = Math.sin(da); const x = fx * c - fz * s2, z = fx * s2 + fz * c; return `${(px + x * L1).toFixed(1)},${(py - z * L1).toFixed(1)}`; };
              return (
                <svg className="minimap-dot" viewBox={vb.join(" ")} onPointerDown={(e) => {
                  const sv = e.currentTarget, pt = sv.createSVGPoint();
                  pt.x = e.clientX; pt.y = e.clientY;
                  const q = pt.matrixTransform(sv.getScreenCTM()!.inverse());
                  const w = walk.current;
                  const p = w.world && freeNear(w.world, fr.invX(q.x), fr.invY(q.y));
                  if (p) { w.x = p.x; w.z = p.y; }
                }}>
                  <polygon points={`${px},${py} ${dirAt(-a)} ${dirAt(a)}`} fill="#e8590c55" />
                  <circle cx={px} cy={py} r={0.35 * fr.S} fill="#e8590c" stroke="#fff" strokeWidth={6} />
                </svg>
              );
            })()}
          </div>
        )}
        {mode === "gezi" && here && !tour && (
          <div className="room-card">
            <b>{here.name}</b>
            <span>{(here.rect.w * here.rect.h).toFixed(1)} m² · {here.rect.w.toFixed(2)} × {here.rect.h.toFixed(2)} m</span>
            <span className="muted">{floor.name} · tavan {(layout.H - layout.slab).toFixed(2)} m</span>
          </div>
        )}
        {tour?.kind === "play" && (
          <>
            {tour.caption?.title && (
              <div className="tour-cap" key={tour.caption.key}>
                <b>{tour.caption.title}</b>
                {tour.caption.sub && <span>{tour.caption.sub}</span>}
              </div>
            )}
            <div className="tour-bar"><div ref={progressBar} /></div>
            <button className="btn small tour-stop" onClick={() => { if (tourRef.current) tourRef.current.cancel = true; }}>■ Turu durdur</button>
          </>
        )}
        {inXr && <div className="xr-note">Gözlükte: sol çubuk yürü · sağ çubuk dön · A / X alt kat · B / Y üst kat</div>}
        {mode === "duzen" && panel && <InteriorPanel floor={floor} items={items} layout={layout} projectName={program.projectName} onPick={(id) => id && setSel(id)} onClose={() => setPanel(false)} />}
      </div>
      <div className="hint">
        {exploded && mode === "dis" ? "Ayrık görünüm: katlar havada ayrıldı · Katmanlar menüsünden taşıyıcı, tesisat, duvar, mobilyayı aç / kapat"
          : mode === "gezi" ? "Yürü: W A S D / ok tuşları (Shift: hızlı) · Bak: sürükle · Dokunmatik: sol alttaki çubukla yürü, ekranı sürükleyerek bak"
          : mode === "duzen" ? "Mobilyayı sürükle: taşı · R: döndür · Delete: sil · Boş yere dokunup Ekle: o noktaya koyar · Boş alanı sürükle: döndür"
          : "Sürükle: döndür · Tekerlek/iki parmak: yakınlaş · Sağ tık/iki parmak sürükle: kaydır"}
      </div>
      {mode === "gezi" && <Joystick onMove={(x, y) => { walk.current.joy = { x, y }; }} />}
      {recAsk && (
        <div className="modal-bg" onClick={() => setRecAsk(false)}>
          <div className="modal rec-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="rec-title">
            <h2 id="rec-title">Tanıtım videosu</h2>
            <p className="muted small" style={{ margin: 0 }}>Planhane binanın çevresinde ve içinde otomatik bir kamera turu çeker: havadan giriş, ön ve bahçe cephesi, öne çıkan odalar (adı ve alanıyla), gün batımı ve gece. Kapanışta ofis bilginiz yazar. Yaklaşık {Math.round(shotsDuration(videoShots(layout, program, 16 / 9, credits)))} saniye; kayıt süresince bu sekmeyi açık tutun.</p>
            <div className="rec-formats">
              {([["Dikey 9:16", "Instagram Reels, TikTok, WhatsApp durum", 1080, 1920], ["Yatay 16:9", "YouTube, sunum, web sitesi", 1920, 1080], ["Kare 1:1", "Instagram gönderisi", 1080, 1080]] as [string, string, number, number][]).map(([name, hint, w, h]) => (
                <button key={name} className="rec-format" onClick={() => { setRecAsk(false); void (recReal ? runRenderedVideo({ w, h }) : runTour({ w, h })); }}>
                  <i style={{ aspectRatio: `${w} / ${h}` }} />
                  <b>{name}</b><span className="muted small">{hint}</span><span className="muted small">{w}×{h}</span>
                </button>
              ))}
            </div>
            {vInfo?.available && (
              <label className={`rec-real ${recReal ? "on" : ""}`}>
                <input type="checkbox" checked={recReal} onChange={(e) => setRecReal(e.target.checked)} disabled={!vInfo.planOk || (vInfo.left !== null && vInfo.left < vInfo.credits)} />
                <span>
                  <b>Fotogerçekçi (render'lı) video</b>
                  <span className="muted small">Her çekim gerçek fotoğraf kalitesinde render'lanır ve kamera hareketiyle canlandırılır: havadan giriş, ön ve bahçe cephesi, 2 oda, gün batımı, gece kapanışı (≈ 30 sn). Hazırlanması 5–10 dakika sürer.
                    {!vInfo.planOk && <> <b>{vInfo.plans || "Üst"} planlarında var.</b> Planınızı Hesap ekranından yükseltebilirsiniz.</>}
                    {vInfo.planOk && vInfo.credits > 0 && <> Bu video <b>{vInfo.credits} render hakkı</b> kullanır{vInfo.left !== null && <> (kalan: {vInfo.left})</>}.</>}
                    {vInfo.planOk && vInfo.left !== null && vInfo.left < vInfo.credits && <> Bu dönem yeterli render hakkınız yok.</>}</span>
                </span>
              </label>
            )}
            {!credits.length && <p className="muted small" style={{ margin: 0 }}>İpucu: Ayarlar'da ofis adınızı ve iletişim bilginizi girerseniz videonun köşesinde ve kapanışında görünür.</p>}
            <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn ghost" onClick={() => setRecAsk(false)}>Vazgeç</button></div>
          </div>
        </div>
      )}
      {(tour?.kind === "keys" || vJob) && (
        <div className="modal-bg">
          <div className="modal rec-modal" role="dialog" aria-label="Render'lı video hazırlanıyor">
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>{!vJob?.error && <span className="rec-dot" />} {vJob?.error ? "Video hazırlanamadı" : "Render'lı tanıtım videosu"}</h2>
            {vJob?.compose && <div className="rec-preview" ref={recPreview} />}
            {vJob?.error ? <p className="small" style={{ margin: 0 }}>{vJob.error}</p> : (
              <p className="muted small" style={{ margin: 0 }}>
                {tour?.kind === "keys" ? `Çekim kareleri alınıyor${tour.caption?.title ? `: ${tour.caption.title}` : "…"}` : vJob?.stage}
                {vJob && !vJob.compose && <><br />Planhane her çekimi fotoğraf gerçekliğinde render'layıp canlandırıyor; genelde 5–10 dakika sürer. Bu sekmeyi açık tutun, bitince video kaydedilir.</>}
              </p>
            )}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              {vJob?.error
                ? <button className="btn" onClick={() => setVJob(null)}>Kapat</button>
                : <button className="btn ghost" onClick={() => { if (tourRef.current) tourRef.current.cancel = true; vAbort.current?.abort(); }}>İptal</button>}
            </div>
          </div>
        </div>
      )}
      {tour?.kind === "record" && (
        <div className="modal-bg">
          <div className="modal rec-modal" role="dialog" aria-label="Video kaydediliyor">
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}><span className="rec-dot" /> Video kaydediliyor</h2>
            <div className="rec-preview" ref={recPreview} />
            <div className="tour-bar static"><div ref={progressBar} /></div>
            <p className="muted small" style={{ margin: 0 }}>{tour.caption?.title ? `Çekim: ${tour.caption.title}` : "Hazırlanıyor…"} · Bitince dosya kaydedilir. Sekmeyi kapatmayın.</p>
            <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn ghost" onClick={() => { if (tourRef.current) tourRef.current.cancel = true; }}>İptal</button></div>
          </div>
        </div>
      )}
      {rendering && <RenderDialog program={program} refImages={refImages} capture={capture} onClose={() => setRendering(false)} onSettings={() => { setRendering(false); onSettings?.(); }} />}
    </div>
  );
}

type Ctx3 = { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; bloom: UnrealBloomPass; nightSky: THREE.Texture; porch: THREE.PointLight; sky: Sky; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; fill: THREE.AmbientLight; envReal: THREE.Texture };

function setPose(c: { camera: THREE.PerspectiveCamera }, p: CamPose) {
  c.camera.position.set(...p.pos);
  c.camera.up.set(0, 1, 0);
  c.camera.lookAt(...p.target);
  const near = p.fov > 55 ? 0.05 : 0.1;
  if (Math.abs(c.camera.fov - p.fov) > 0.01 || c.camera.near !== near) { c.camera.fov = p.fov; c.camera.near = near; c.camera.updateProjectionMatrix(); }
}

/** Gerçekçi görünümde ışık atmosferi: gündüz, gün batımı, gece (gece pencereler içeriden yanar). */
function applyAmbience(c: Ctx3, a: Ambience, inside: boolean, L: BuildingLayout) {
  const u = c.sky.material.uniforms;
  const center = new THREE.Vector3(L.W / 2, 0, L.D / 2);
  const dir = a === "gunduz" ? (c.sun.userData.dir as THREE.Vector3).clone()
    : a === "gunbatimi" ? new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 7), THREE.MathUtils.degToRad(245))
    : new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 35), THREE.MathUtils.degToRad(150));
  c.sun.position.copy(center).addScaledVector(dir, 60);
  c.sun.target.position.copy(center);
  const fog = c.scene.fog as THREE.Fog | null;
  setGlassInside(inside);
  if (a === "gece") {
    if (c.sky.parent) c.scene.remove(c.sky);
    c.scene.background = c.nightSky;
    c.scene.backgroundIntensity = 1;
    c.scene.environment = c.envReal;
    c.scene.environmentIntensity = 0.02;
    c.sun.color.set(0x9db4ff);
    c.sun.intensity = 0.4;
    c.hemi.color.set(0x34466e); c.hemi.groundColor.set(0x0d0f14);
    c.hemi.intensity = 0.3;
    c.renderer.toneMappingExposure = 1.05;
    if (fog) { fog.color.set(FOG.gece); fog.near = 30; fog.far = 220; }
    setGlassGlow(inside ? 0 : 1.2);
    setGlassEnv(c.envReal, 0.03);
    c.porch.intensity = inside ? 0 : 6;
    c.bloom.enabled = !inside;
    c.bloom.strength = 0.6; c.bloom.threshold = 0.75; c.bloom.radius = 0.5;
  } else {
    if (!c.sky.parent) c.scene.add(c.sky);
    c.scene.background = null;
    c.scene.environment = c.envReal;
    u.sunPosition.value.copy(dir);
    u.turbidity.value = a === "gunbatimi" ? 9 : 4;
    u.rayleigh.value = a === "gunbatimi" ? 3.2 : 1.4;
    c.scene.environmentIntensity = a === "gunbatimi" ? 0.08 : 0.13;
    c.sun.color.set(a === "gunbatimi" ? 0xff7a33 : 0xfff4e5);
    c.sun.intensity = a === "gunbatimi" ? 3.4 : 6.5;
    c.hemi.color.set(a === "gunbatimi" ? 0xffa86b : 0xdfe9ff); c.hemi.groundColor.set(a === "gunbatimi" ? 0x5a4a5e : 0x8a9670);
    c.hemi.intensity = inside ? 0.5 : a === "gunbatimi" ? 0.35 : 0.12;
    c.renderer.toneMappingExposure = a === "gunbatimi" ? 0.62 : 0.64;
    if (fog) { fog.color.set(a === "gunbatimi" ? FOG.gunbatimi : FOG.gunduz); fog.near = 45; fog.far = a === "gunbatimi" ? 260 : 320; }
    setGlassGlow(a === "gunbatimi" && !inside ? 0.55 : 0);
    setGlassEnv(c.envReal, a === "gunbatimi" ? 0.2 : 0.55);
    c.porch.intensity = 0;
    c.bloom.enabled = a === "gunbatimi" && !inside;
    c.bloom.strength = 0.35; c.bloom.threshold = 0.9; c.bloom.radius = 0.4;
  }
  c.fill.intensity = inside ? 1.6 : 0;
}

/** Ufuk sisinin rengi (gökyüzünün ufuk tonuna yakın; doğrusal renk uzayında, ton eşlemeden önce) */
const FOG = { gunduz: 0xd6e2ee, gunbatimi: 0xd9a07a, gece: 0x0d1626 };

/** Gece gökyüzü: ufukta lacivert-mor ışık kirliliği, tepede koyu, yıldızlar (eşdikdörtgen doku) */
function makeNightSky() {
  const W = 2048, H = 1024;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d")!;
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, "#01030a");
  grd.addColorStop(0.35, "#040b1c");
  grd.addColorStop(0.48, "#13213d");
  grd.addColorStop(0.5, "#1c2a44");
  grd.addColorStop(0.52, "#0b1220");
  grd.addColorStop(1, "#05070b");
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  let s = 12345;
  const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 1800; i++) {
    const y = Math.pow(r(), 1.6) * H * 0.46;
    const b = r();
    g.fillStyle = `rgba(255,${235 + Math.floor(r() * 20)},${215 + Math.floor(r() * 40)},${0.25 + b * 0.75})`;
    const sz = b > 0.97 ? 2.2 : b > 0.85 ? 1.5 : 1;
    g.fillRect(r() * W, y, sz, sz);
  }
  // ay
  const mx = W * 0.62, my = H * 0.2;
  const mg = g.createRadialGradient(mx, my, 0, mx, my, 60);
  mg.addColorStop(0, "rgba(240,240,255,1)"); mg.addColorStop(0.18, "rgba(230,232,250,1)"); mg.addColorStop(0.22, "rgba(170,185,230,.35)"); mg.addColorStop(1, "rgba(80,100,160,0)");
  g.fillStyle = mg;
  g.fillRect(mx - 60, my - 60, 120, 120);
  const t = new THREE.CanvasTexture(cv);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Tarayıcının kaydedebildiği video biçimi: önce MP4 (Instagram / WhatsApp doğrudan açar), yoksa WebM. */
function pickMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  for (const m of ["video/mp4;codecs=avc1.640028", "video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"])
    if (MediaRecorder.isTypeSupported(m)) return m;
  return "";
}

/** Videoya yazı: alt bant (oda adı, alan) ya da giriş / kapanışta ortada büyük başlık; köşede ofis adı. */
function drawCaption(g: CanvasRenderingContext2D, W: number, H: number, sh: Shot, local: number, big: boolean, brand: string) {
  const fade = Math.max(0, Math.min(1, (local - 0.3) / 0.5, (sh.dur - local) / 0.5));
  const s = Math.min(W, H);
  g.save();
  g.textBaseline = "alphabetic";
  // köşe imzası
  g.globalAlpha = 0.85;
  g.font = `600 ${Math.round(s * 0.026)}px Inter, "Segoe UI", Arial, sans-serif`;
  g.fillStyle = "#fff";
  g.shadowColor = "rgba(0,0,0,.45)"; g.shadowBlur = s * 0.012;
  g.fillText(brand, s * 0.045, s * 0.07);
  g.shadowBlur = 0;
  if (sh.title && fade > 0) {
    g.globalAlpha = fade;
    if (big) {
      const grad = g.createLinearGradient(0, H * 0.35, 0, H * 0.75);
      grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(0.5, "rgba(0,0,0,.42)"); grad.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = grad; g.fillRect(0, H * 0.35, W, H * 0.4);
      g.fillStyle = "#fff"; g.textAlign = "center";
      fitText(g, sh.title, W * 0.86, Math.round(s * 0.085), 700);
      g.fillText(sh.title, W / 2, H * 0.55);
      if (sh.sub) { g.globalAlpha = fade * 0.9; fitText(g, sh.sub, W * 0.86, Math.round(s * 0.036), 500); g.fillText(sh.sub, W / 2, H * 0.55 + s * 0.07); }
    } else {
      const y0 = H - s * (W < H ? 0.42 : 0.2);
      const grad = g.createLinearGradient(0, y0 - s * 0.08, 0, H);
      grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(1, "rgba(0,0,0,.55)");
      g.fillStyle = grad; g.fillRect(0, y0 - s * 0.08, W, H - y0 + s * 0.08);
      const x = s * 0.06;
      g.fillStyle = "#e7b26b"; g.fillRect(x, y0 - s * 0.055, s * 0.07, s * 0.008);
      g.fillStyle = "#fff"; g.textAlign = "left";
      fitText(g, sh.title, W - 2 * x, Math.round(s * 0.07), 700);
      g.fillText(sh.title, x, y0 + s * 0.03);
      if (sh.sub) { g.globalAlpha = fade * 0.9; fitText(g, sh.sub, W - 2 * x, Math.round(s * 0.034), 500); g.fillText(sh.sub, x, y0 + s * 0.085); }
    }
  }
  g.restore();
}
function fitText(g: CanvasRenderingContext2D, t: string, max: number, size: number, weight: number) {
  let px = size;
  for (;;) {
    g.font = `${weight} ${px}px Inter, "Segoe UI", Arial, sans-serif`;
    if (g.measureText(t).width <= max || px <= 10) return;
    px = Math.floor(px * 0.92);
  }
}

/** Render'lı videoda çekimlerin kamera hareketi (video modeline İngilizce) */
const SHOT_MOVE: Record<string, string> = {
  giris: "slow aerial drone descent, gently arcing towards the building",
  on: "slow lateral tracking shot along the front facade at eye level",
  bahce: "slow drone arc around the rear garden facade",
  oda: "slow gimbal pan across the room at eye level",
  gunbatimi: "slow aerial orbit around the house at sunset",
  kapanis: "slow rising drone pull-back at night",
};

/** Klipleri sırayla oynatıp yazılarla tek videoya kaydeder (MediaRecorder). */
async function composeClips(list: { data: string; shot: Shot }[], size: { w: number; h: number }, mime: string, brand: string, preview: React.RefObject<HTMLDivElement | null>, signal: AbortSignal): Promise<Blob | null> {
  const { w: W, h: H } = size;
  const comp = document.createElement("canvas");
  comp.width = W; comp.height = H;
  const g = comp.getContext("2d")!;
  g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
  // önce hepsini yükle: geçişler kesintisiz olsun
  const vids = await Promise.all(list.map(async (x) => {
    const url = URL.createObjectURL(await (await fetch(x.data)).blob());
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    await new Promise<void>((ok, bad) => { v.oncanplaythrough = () => ok(); v.onerror = () => bad(new Error("Video çekimi açılamadı.")); });
    return { v, url, shot: x.shot };
  }));
  await new Promise((r) => setTimeout(r, 0));
  preview.current?.replaceChildren(comp);
  const rec = new MediaRecorder(comp.captureStream(30), { mimeType: mime, videoBitsPerSecond: 12_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.start(500);
  try {
    for (let i = 0; i < vids.length; i++) {
      const { v, shot } = vids[i];
      if (signal.aborted) throw new DOMException("İptal", "AbortError");
      const dur = v.duration || shot.dur;
      const sh = { ...shot, dur };
      // kadrajı doldur (cover)
      const s = Math.max(W / v.videoWidth, H / v.videoHeight);
      const dw = v.videoWidth * s, dh = v.videoHeight * s;
      await v.play();
      await new Promise<void>((done) => {
        const draw = () => {
          g.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
          drawCaption(g, W, H, sh, v.currentTime, i === 0 || i === vids.length - 1, brand);
          if (v.ended || signal.aborted) { done(); return; }
          requestAnimationFrame(draw);
        };
        requestAnimationFrame(draw);
      });
    }
  } finally {
    await new Promise<void>((r) => { rec.onstop = () => r(); rec.stop(); });
    for (const x of vids) URL.revokeObjectURL(x.url);
  }
  if (signal.aborted) return null;
  return new Blob(chunks, { type: mime.split(";")[0] });
}

/** Render talimatı için oda ve mobilya adları (İngilizce) */
const ROOM_EN: Record<string, string> = {
  salon: "living room", yemek: "dining room", mutfak: "kitchen", ebeveyn: "master bedroom", yatak: "bedroom", cocuk: "child's bedroom", misafir: "guest bedroom",
  calisma: "study", ofis: "home office", banyo: "bathroom", wc: "guest toilet", camasir: "laundry room", giyinme: "walk-in wardrobe", hol: "hallway", koridor: "corridor",
  antre: "entrance hall", kiler: "pantry", depo: "storage room", garaj: "garage", merdiven: "stair hall",
};
const FURN_EN: Record<string, string> = {
  bed: "bed", nightstand: "bedside tables with lamps", wardrobe: "built-in wardrobe", sofa: "sofa", armchair: "armchair", coffeeTable: "coffee table", tvUnit: "low TV unit with TV",
  table: "dining table", chair: "chairs", counter: "kitchen worktop with base and wall cabinets", island: "kitchen island", fridge: "tall fridge", hob: "cooktop with hood", sink: "kitchen sink",
  wc: "wall-hung toilet", basin: "washbasin with mirror", shower: "walk-in shower with glass screen", bathtub: "bathtub", desk: "desk", washer: "washing machine", car: "car",
  shelf: "bookshelf", rug: "rug", plant: "potted plant", floorLamp: "floor lamp", dresser: "chest of drawers", bench: "bench",
};

/** Dokunmatik ekranlarda yürüme çubuğu (fareyle de sürüklenebilir) */
function Joystick({ onMove }: { onMove: (x: number, y: number) => void }) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const base = useRef<HTMLDivElement>(null);
  const R = 44;
  const move = (e: React.PointerEvent) => {
    const r = base.current!.getBoundingClientRect();
    let x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
    const l = Math.hypot(x, y);
    if (l > R) { x = (x / l) * R; y = (y / l) * R; }
    setKnob({ x, y });
    onMove(x / R, y / R);
  };
  const end = () => { setKnob({ x: 0, y: 0 }); onMove(0, 0); };
  return (
    <div
      ref={base}
      className="joystick"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e); }}
      onPointerUp={end}
      onPointerCancel={end}
      aria-label="Yürüme çubuğu"
    >
      <div className="knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}
