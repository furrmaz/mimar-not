import { useEffect, useMemo, useRef, useState } from "react";
import type { Program } from "./shared/schema";
import { buildLayout } from "./geometry/layout";
import { planSVG, sectionSVG, elevationSVG, sitePlanSVG, setAntet, FACADE_NAMES, type Facade } from "./geometry/svg";
import { buildDXF, type DxfUnit, type DxfLayerScheme } from "./geometry/dxf";
import { desktop } from "./desktop";
import { SettingsDialog } from "./components/SettingsDialog";
import { ProgramEditor } from "./components/ProgramEditor";
import { ZoningPanel } from "./components/ZoningPanel";
import { ThreeView } from "./components/ThreeView";
import { AuditPanel } from "./components/AuditPanel";
import { SheetsPanel } from "./components/SheetsPanel";
import { PinOverlay, PlanNotesCard, newNoteId, notesToRevision } from "./components/PlanNotes";
import { listShares, shareComments } from "./cloud";
import { analysisSVG } from "./geometry/analysis";
import { openingScheduleSVG, roomScheduleSVG } from "./geometry/schedules";
import { DETAILS, detailSVG } from "./geometry/details";
import { projectAudit, type AuditItem } from "./geometry/audit";
import { briefChecks } from "./components/RequirementsCard";
import { SvgSheet } from "./components/SvgSheet";
import { type PlanNote, download, fromProjectFile, generateProgram, lastGen, loadProjects, newProject, saveOutput, saveProjects, setCurrentProject, slug, toProjectFile, type Project } from "./store";
import { SAMPLE_NOTES, SAMPLE_PROGRAM } from "./sample";
import { useDictation } from "./useDictation";
import { MeetingRecorder } from "./components/MeetingRecorder";
import { RenovationCard } from "./components/RenovationCard";
import { ComparePanel } from "./components/ComparePanel";
import type { Reno } from "./store";
import { AreasPanel, IssueList, costBlocksOf } from "./components/AreasPanel";
import { AdjacencyCard, MassingPicker, StylePicker, VariantPicker } from "./components/Variants";
import { PlanEditOverlay } from "./components/PlanEditor";
import { buildIFC } from "./geometry/ifc";
import { UpdateButton } from "./components/UpdateButton";
import { BriefPanel } from "./components/BriefPanel";
import { HomeWizard } from "./components/HomeWizard";
import { CadEditor } from "./components/CadEditor";
import { RevisionBox } from "./components/RevisionBox";
import { applyBrief, briefForPrompt, dataUrlToImage } from "./brief";
import { loadOffice, todayTR, type OfficeInfo } from "./office";
import { roomChecks } from "./geometry/roomcheck";
import { regulationOf, parcelLabel, permitInfo } from "./geometry/permit";
import { ruhsatSheetList, coverSVG } from "./geometry/ruhsatset";
import { withSheetNo } from "./geometry/svg";
import { blockTypeKey, blockView, isMultiBlock, unitCounts } from "./geometry/blocks";
import { BlocksEditor } from "./components/BlocksEditor";
import { SITE_NOTES, SITE_PROGRAM } from "./sample-site";
import { RequirementsCard } from "./components/RequirementsCard";
import { STANDALONE, isNative, loadKeys } from "./platform";
import { AccountChip, AccountDialog, ownerLink } from "./components/AccountDialog";
import { ShareDialog } from "./components/ShareDialog";
import { recordLesson } from "./lessons";
import { costReport, loadCostSettings } from "./geometry/costreport";
import { smartMarkers } from "./geometry/smarthome";
import { SmartLegend } from "./components/SmartLegend";
import { TeamDialog } from "./components/TeamDialog";
import { VersionsDialog } from "./components/VersionsDialog";
import { CostReportPrint } from "./components/CostReportPrint";
import { areaTable } from "./geometry/roomcheck";
import { OfficeDialog } from "./components/OfficeDialog";
import { cachedMe, cloudConfigured, onAccount, refreshMe, signedIn, type Me } from "./cloud";

/** Demo derlemesi (VITE_DEMO=1): API ve indirmeler olmadan, örnek projeyle açılır. */
const DEMO = import.meta.env.VITE_DEMO === "1";

type Tab = "program" | "plan" | "cad" | "section" | "elevation" | "3d" | "zoning" | "areas" | "audit" | "sheets" | "compare";
const TABS: { id: Tab; label: string }[] = [
  { id: "program", label: "Program" },
  { id: "plan", label: "Kat Planları" },
  { id: "cad", label: "CAD Çizim" },
  { id: "section", label: "Kesit" },
  { id: "elevation", label: "Cepheler" },
  { id: "3d", label: "3D Model" },
  { id: "sheets", label: "Analiz & Listeler" },
  { id: "zoning", label: "İmar & Vaziyet" },
  { id: "areas", label: "Alanlar & Maliyet" },
  { id: "audit", label: "Denetim" },
];

/** Bireysel (ev sahibi) paneli: sade sekmeler, mimari / ruhsat araçları yok */
const SIMPLE_TABS: { id: Tab; label: string }[] = [
  { id: "plan", label: "Planlar" },
  { id: "3d", label: "3D & İçini gez" },
  { id: "elevation", label: "Dış görünüş" },
  { id: "areas", label: "Alanlar & Maliyet" },
  { id: "program", label: "İsteklerim" },
];
type Panel = "pro" | "ev";

export default function App() {
  const [projects, setProjects] = useState<Project[]>(() => {
    const list = loadProjects();
    if (list.length) return list;
    if (DEMO) return [{ ...newProject(SAMPLE_PROGRAM.clientName), notes: SAMPLE_NOTES, program: structuredClone(SAMPLE_PROGRAM) }];
    return [newProject("İlk görüşme")];
  });
  const [activeId, setActiveId] = useState(projects[0].id);
  const [tab, setTab] = useState<Tab>(DEMO ? "plan" : "program");
  const [editPlan, setEditPlan] = useState(false);
  /** CAD sekmesinde not paneli varsayılan kapalı (çizim alanı geniş) */
  const [showNotes, setShowNotes] = useState(false);
  const [office, setOffice] = useState<OfficeInfo>(loadOffice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [genInfo, setGenInfo] = useState<{ warnings: string[]; hasRaw: boolean } | null>(null);
  const syncGen = () => setGenInfo({ warnings: lastGen.warnings, hasRaw: lastGen.raw != null });
  const [floorIdx, setFloorIdx] = useState(0);
  const [blockIdx, setBlockIdx] = useState(0);
  const [facade, setFacade] = useState<Facade>("front");
  const [apiInfo, setApiInfo] = useState<{ ok: boolean; hasKey: boolean; model?: string } | null>(null);
  const project = projects.find((p) => p.id === activeId) ?? projects[0];
  const [showSettings, setShowSettings] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [printMode, setPrintMode] = useState<"set" | "sunum" | "maliyet">("set");
  const [showOffice, setShowOffice] = useState(false);
  const [showTeam, setShowTeam] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const CLOUD = !DEMO && cloudConfigured();
  const [me, setMe] = useState<Me | null>(() => (signedIn() ? cachedMe() : null));
  /** Ev sahibi hesabı: notlar ekranı mimar diliyle değil, adım adım sorularla */
  const owner = me?.kind === "bireysel";
  /** İki panel: profesyonel (mimar, CAD ve ruhsat araçları) ve bireysel (ev sahibi, sade). Ev sahibi hesabı hep bireysel panelde. */
  const [panelPref, setPanelPref] = useState<Panel>(() => {
    try { return (localStorage.getItem("mimar-not.panel") as Panel) || (ownerLink() ? "ev" : "pro"); } catch { return "pro"; }
  });
  useEffect(() => { try { localStorage.setItem("mimar-not.panel", panelPref); } catch { /* yoksay */ } }, [panelPref]);
  const panel: Panel = owner ? "ev" : panelPref;
  const simple = panel === "ev";
  const [wizard, setWizard] = useState(false);
  // Sitedeki "Ev sahipleri" bağlantısından gelen ziyaretçiye hesap penceresi hemen açılır
  const [account, setAccount] = useState<{ reason?: string } | null>(() => (CLOUD && !signedIn() && ownerLink() ? {} : null));
  useEffect(() => {
    if (!CLOUD) return;
    const off = onAccount(setMe);
    const open = (e: Event) => setAccount({ reason: (e as CustomEvent<string | undefined>).detail });
    window.addEventListener("mimarnot:account-dialog", open);
    if (signedIn()) refreshMe().catch(() => {});
    return () => { off(); window.removeEventListener("mimarnot:account-dialog", open); };
  }, []);
  const [toast, setToast] = useState<string | null>(null);
  const [dxfUnit, setDxfUnit] = useState<DxfUnit>(() => {
    try { return (localStorage.getItem("mimar-not.dxfUnit") as DxfUnit) || "cm"; } catch { return "cm"; }
  });
  useEffect(() => { try { localStorage.setItem("mimar-not.dxfUnit", dxfUnit); } catch { /* yoksay */ } }, [dxfUnit]);
  const [dxfLayers, setDxfLayers] = useState<DxfLayerScheme>(() => {
    try { return (localStorage.getItem("mimar-not.dxfLayers") as DxfLayerScheme) || "ek4"; } catch { return "ek4"; }
  });
  useEffect(() => { try { localStorage.setItem("mimar-not.dxfLayers", dxfLayers); } catch { /* yoksay */ } }, [dxfLayers]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); } }, [toast]);

  useEffect(() => saveProjects(projects), [projects]);
  useEffect(() => {
    if (DEMO) return;
    refreshHealth();
  }, []);
  function refreshHealth() {
    if (STANDALONE) {
      const hasKey = Boolean(loadKeys().claude);
      setApiInfo({ ok: true, hasKey });
      if (!hasKey && !CLOUD) setShowSettings(true);
      if (!hasKey && CLOUD && !signedIn()) setAccount({});
      return;
    }
    fetch("api/health")
      .then((r) => r.json())
      .then((d) => {
        setApiInfo({ ok: true, hasKey: d.hasKey, model: d.model });
        if (desktop && !d.hasKey && !CLOUD) setShowSettings(true);
        if (!d.hasKey && CLOUD && !signedIn()) setAccount({});
      })
      .catch(() => setApiInfo({ ok: false, hasKey: false }));
  }

  const update = (patch: Partial<Project>) =>
    setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, ...patch, updatedAt: Date.now() } : p)));

  const dictation = useDictation((text) => {
    setProjects((list) =>
      list.map((p) => (p.id === project.id ? { ...p, notes: (p.notes ? p.notes.trimEnd() + " " : "") + text, updatedAt: Date.now() } : p)),
    );
  });

  const program = project.program;
  // Antet bilgileri: çizimler bu render'da üretilmeden önce ayarlanır
  setAntet(office, { name: program?.projectName ?? "", client: program?.clientName ?? "", date: todayTR(), parcel: program ? parcelLabel(program) : "" });
  useEffect(() => setCurrentProject(program?.projectName || project.title), [program?.projectName, project.title]);
  // Çok bloklu projede çizimler seçili bloğun görünümünden üretilir
  const multi = !!program && isMultiBlock(program);
  const nBlocks = program?.blocks?.length ?? 0;
  const blockSel = Math.min(blockIdx, Math.max(0, nBlocks - 1));
  const view = useMemo(() => (program ? blockView(program, blockSel) : undefined), [program, blockSel]);
  const layout = useMemo(() => (view ? buildLayout(view) : null), [view]);
  const issues = useMemo(() => (layout && view ? roomChecks(layout, regulationOf(view)) : []), [layout, view]);
  const flagged = useMemo(() => new Set(issues.filter((i) => !i.soft).map((i) => i.roomId)), [issues]);
  const audit = useMemo(() => (view && layout ? projectAudit(view, layout, briefChecks(view, project.brief)) : null), [view, layout, project.brief]);
  /** Planda gösterilen denetim maddesi; tesisat şeması ve denetim işaretleri katmanları */
  const [focus, setFocus] = useState<AuditItem | null>(null);
  const [showMep, setShowMep] = useState(false);
  const [showSmart, setShowSmart] = useState(false);
  const smartMk = useMemo(() => (layout && showSmart ? smartMarkers(layout) : []), [layout, showSmart]);
  const [showMarks, setShowMarks] = useState(false);
  /** Plan üstü not bırakma modu ve seçili not */
  const [noting, setNoting] = useState(false);
  const [activeNote, setActiveNote] = useState<string | null>(null);
  const planNotes = project.planNotes ?? [];
  const setPlanNotes = (n: PlanNote[]) => update({ planNotes: n });
  const applyNotes = async (open: PlanNote[]) => {
    if (!layout || !open.length) return;
    const ids = new Set(open.map((n) => n.id));
    if (await revise(notesToRevision(layout, open))) {
      // revise projeyi güncelledi; notları en güncel listeden işaretle
      setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, planNotes: (p.planNotes ?? []).map((n) => (ids.has(n.id) ? { ...n, done: true } : n)) } : p)));
      setToast(`${open.length} not uygulandı. Beğenmezseniz 'Geri al'.`);
    }
  };
  const importComments = async () => {
    try {
      const mine = (await listShares()).find((r) => r.projectId === project.id);
      if (!mine) { setToast("Bu proje için paylaşım bağlantısı yok. Önce 'Müşteriyle paylaş'."); return; }
      const list = await shareComments(mine.token);
      const have = new Set(planNotes.map((n) => n.commentId).filter((v) => v != null));
      const fresh = list.filter((c) => !have.has(c.id) && (c.pin?.block == null || c.pin.block === blockSel));
      if (!fresh.length) { setToast("Yeni müşteri yorumu yok."); return; }
      setPlanNotes([...planNotes, ...fresh.map((c) => ({ id: newNoteId(), level: c.pin ? c.pin.level : null, x: c.pin?.x ?? 0, y: c.pin?.y ?? 0, text: c.text, from: c.name || "Müşteri", commentId: c.id, at: c.at }))]);
      setToast(`${fresh.length} müşteri yorumu nota eklendi.`);
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { if (tab === "compare" && !project.existing) setTab("plan"); }, [tab, project.existing]);
  useEffect(() => { if (simple && !SIMPLE_TABS.some((t) => t.id === tab)) setTab("plan"); if (simple) setEditPlan(false); }, [simple, tab]);
  useEffect(() => {
    if (layout && floorIdx >= layout.floors.length) setFloorIdx(0);
  }, [layout, floorIdx]);

  const canGenerate = project.notes.trim().length >= 10 || (project.refImages?.length ?? 0) > 0 || Boolean(briefForPrompt(project.brief));
  const run = async (mode: "new" | "update") => {
    if (DEMO) {
      setError("Bu demo sürümünde yapay zekâ bağlantısı yok. Notları düzenleyip programı elle değiştirebilirsiniz; tam sürümde bu düğme notlardan yeni program üretir.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const images = (project.refImages ?? []).map(dataUrlToImage).filter(Boolean) as { mediaType: string; data: string }[];
      const raw = await generateProgram(project.notes, mode === "update" ? program : null, { brief: briefForPrompt(project.brief), images }, startCall());
      let p = applyBrief(raw, project.brief);
      if (mode === "update" && program?.design) p = { ...p, design: program.design };
      update({
        program: p,
        title: p.clientName || p.projectName || project.title,
        history: pushHistory(project, mode === "update" ? "Notlarla güncellemeden önce" : "Yeniden üretimden önce"),
      });
      setTab(mode === "update" ? tab : "program");
      syncGen();
      // telefonda: sonuç notların altında kalmasın
      if (window.innerWidth < 900) setTimeout(() => document.querySelector(".workspace")?.scrollIntoView({ behavior: "smooth" }), 100);
    } catch (e) {
      if (!isAbort(e)) { setError((e as Error).message); syncGen(); }
    } finally {
      setBusy(false);
    }
  };

  /** Mevcut plan üzerinden: rölöveden mevcut durumu çıkar ya da tadilat / dönüşüm önerisi üret */
  const runReno = async (task: "existing" | "tadilat" | "donusum", reno?: Reno) => {
    if (DEMO) { setError("Bu demo sürümünde yapay zekâ bağlantısı yok."); return; }
    setBusy(true);
    setError(null);
    try {
      if (task === "existing") {
        const images = (project.refImages ?? []).map(dataUrlToImage).filter(Boolean) as { mediaType: string; data: string }[];
        const p = applyBrief(await generateProgram(project.notes, null, { brief: briefForPrompt(project.brief), images, task }, startCall()), project.brief);
        update({ existing: p, program: p, title: p.clientName || p.projectName || project.title, history: pushHistory(project, "Mevcut durum okunmadan önce") });
        setTab("plan");
        setToast("Mevcut durum çıkarıldı. Planı kontrol edin, gerekirse düzeltip 'Ekrandakini mevcut durum yap' deyin; sonra öneri üretin.");
      } else {
        if (!project.existing) return;
        // mevcut plan görselleri yeniden gönderilmez (mevcut durum zaten okundu)
        let p = applyBrief(await generateProgram(project.notes, null, { brief: briefForPrompt(project.brief), task, existingProgram: project.existing, ownerGain: reno?.ownerGain }, startCall()), project.brief);
        // tadilatta mevcut planın yerleşim seçenekleri (alternatif, sütun sınırları, kütle) korunur: duvarlar mümkün olduğunca yerinde kalır
        if (task === "tadilat" && project.existing.design) p = { ...p, design: structuredClone(project.existing.design) };
        update({ program: p, reno: reno ?? project.reno, title: p.clientName || p.projectName || project.title, history: pushHistory(project, task === "tadilat" ? "Tadilat önerisinden önce" : "Dönüşüm önerisinden önce") });
        setTab("compare");
        setToast(task === "tadilat" ? "Tadilat önerisi hazır. 'Mevcut ↔ Öneri' sekmesinde yıkım / yapım planını görün." : "Dönüşüm önerisi hazır. 'Mevcut ↔ Öneri' sekmesinde hak sahibi eşleştirmesini görün.");
      }
      syncGen();
    } catch (e) {
      if (!isAbort(e)) { setError((e as Error).message); syncGen(); }
    } finally {
      setBusy(false);
    }
  };

  const abortRef = useRef<AbortController | null>(null);
  const startCall = () => {
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    return abortRef.current.signal;
  };
  const stop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setToast("Üretim durduruldu. Proje değişmedi.");
  };
  const isAbort = (e: unknown) => (e as Error)?.name === "AbortError";

  const pushHistory = (pr: Project, label: string) =>
    pr.program ? [...(pr.history ?? []), { program: pr.program, label, at: Date.now() }].slice(-10) : pr.history;

  const revise = async (text: string) => {
    if (!program) return false;
    if (DEMO) {
      setError("Bu demo sürümünde yapay zekâ bağlantısı yok; düzeltmeler tam sürümde Planhane ile uygulanır.");
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      const raw = await generateProgram(project.notes, program, { revision: text }, startCall());
      const p = { ...raw, design: program.design };
      update({ program: p, history: [...(project.history ?? []), { program, label: `Düzeltme: ${text.slice(0, 80)}`, at: Date.now() }].slice(-10) });
      recordLesson(text);
      setToast("Düzeltme uygulandı. Beğenmezseniz 'Geri al'.");
      syncGen();
      return true;
    } catch (e) {
      if (!isAbort(e)) { setError((e as Error).message); syncGen(); }
      return false;
    } finally {
      setBusy(false);
    }
  };
  const undo = () => {
    const h = project.history ?? [];
    const last = h[h.length - 1];
    if (!last) return;
    update({ program: last.program, history: h.slice(0, -1) });
    setToast(`Geri alındı (${last.label}).`);
  };

  const loadSample = () => {
    update({ notes: SAMPLE_NOTES, program: structuredClone(SAMPLE_PROGRAM), title: SAMPLE_PROGRAM.clientName });
    setTab("plan");
  };
  const loadSiteSample = () => {
    update({ notes: SITE_NOTES, program: structuredClone(SITE_PROGRAM), title: SITE_PROGRAM.clientName });
    setBlockIdx(0);
    setFloorIdx(0);
    setTab("plan");
  };

  const addProject = () => {
    const p = newProject(`Görüşme ${projects.length + 1}`);
    setProjects([p, ...projects]);
    setActiveId(p.id);
    setTab("program");
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const saveProjectFile = async (saveAs = false) => {
    const content = toProjectFile(project);
    const name = program?.projectName || project.title;
    if (desktop) {
      const r = await desktop.saveProject(name, content, saveAs ? undefined : project.filePath);
      if (r.saved) {
        update({ filePath: r.path });
        setToast(`Proje kaydedildi: ${r.path}`);
      }
    } else {
      download(`${slug(name)}.planhane`, content, "application/json");
    }
  };
  /** Ekipteki ortak projeyi aç: bu cihazda kopyası varsa güncellenir, yoksa yeni proje olarak eklenir */
  const openTeamProject = (t: { id: string; head: number; title: string; data: unknown }) => {
    try {
      const p = fromProjectFile(JSON.stringify(t.data));
      const local = projects.find((x) => x.team?.id === t.id);
      if (local) {
        const hist = local.program ? [...(local.history ?? []), { program: local.program, label: `Ekipten s${t.head} açılmadan önce`, at: Date.now() }].slice(-10) : local.history;
        setProjects((list) => list.map((x) => (x.id === local.id ? { ...x, title: t.title, notes: p.notes, program: p.program, brief: p.brief, refImages: p.refImages, planNotes: p.planNotes, history: hist, team: { id: t.id, head: t.head }, updatedAt: Date.now() } : x)));
        setActiveId(local.id);
      } else {
        const np = { ...p, title: t.title, team: { id: t.id, head: t.head } };
        setProjects((list) => [np, ...list]);
        setActiveId(np.id);
      }
      setTab(p.program ? "plan" : "program");
      setToast(`Ortak proje açıldı: ${t.title} (s${t.head})`);
    } catch (e) { setError((e as Error).message); }
  };
  const importProject = (text: string, filePath?: string) => {
    try {
      const p = { ...fromProjectFile(text), filePath };
      setProjects((list) => [p, ...list]);
      setActiveId(p.id);
      setTab(p.program ? "plan" : "program");
      setToast(`Açıldı: ${p.title}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const openProjectFile = async () => {
    if (desktop) {
      const r = await desktop.openProject();
      if (r) importProject(r.content, r.path);
    } else fileInput.current?.click();
  };
  // Menü ve klavye kısayolları (Ctrl+S, Ctrl+O)
  const handlers = useRef({ saveProjectFile, openProjectFile });
  handlers.current = { saveProjectFile, openProjectFile };
  useEffect(() => {
    const off = desktop?.onMenu((cmd) => {
      if (cmd === "save") handlers.current.saveProjectFile();
      if (cmd === "saveAs") handlers.current.saveProjectFile(true);
      if (cmd === "open") handlers.current.openProjectFile();
    });
    const onKey = (e: KeyboardEvent) => {
      if (desktop || !(e.ctrlKey || e.metaKey)) return;
      if (e.key === "s") { e.preventDefault(); handlers.current.saveProjectFile(); }
      if (e.key === "o") { e.preventDefault(); handlers.current.openProjectFile(); }
    };
    window.addEventListener("keydown", onKey);
    return () => { off?.(); window.removeEventListener("keydown", onKey); };
  }, []);

  const deleteProject = () => {
    if (!confirm(`"${project.title}" silinsin mi?`)) return;
    const rest = projects.filter((p) => p.id !== project.id);
    const next = rest.length ? rest : [newProject()];
    setProjects(next);
    setActiveId(next[0].id);
  };

  const setProgram = (p: Program) => update({ program: p });
  /** Blok görünümünde yapılan değişiklikleri (yerleşim tercihi, imar, arsa, malzeme) projeye yaz */
  const setView = (v: Program) => {
    if (!program || !multi) return setProgram(v);
    setProgram({ ...program, design: v.design, zoning: v.zoning, site: v.site, materials: v.materials, facade: v.facade, style: v.style, floorHeight: v.floorHeight, roof: v.roof });
  };

  const sendToAutoCAD = async () => {
    if (!view || !layout) return;
    const dxf = buildDXF(layout, view, dxfUnit, { ...office, date: todayTR() }, dxfLayers);
    const code = permitInfo(view).projectCode.trim();
    const name = `${code ? `${code}_MM - ` : ""}${view.projectName} - ruhsat seti`;
    if (desktop) {
      const r = await desktop.saveAndOpen(view.projectName, name, "dxf", dxf);
      setToast(r.ok ? `Kaydedildi ve açılıyor: ${r.path}` : r.error?.includes("yazılamadı") ? r.error : `Kaydedildi: ${r.path}. DXF dosyalarını açacak program bulunamadı; dosyayı AutoCAD'de elle açın.`);
    } else {
      await saveOutput(name, "dxf", dxf);
    }
  };
  /** Ruhsat seti PDF/A-2b: tek dosya ya da her pafta ayrı PDF (ZIP, Dijital Proje Yönetmeliği adlandırması) */
  const savePdfA = async (kind: "tek" | "ayri") => {
    if (!view || !layout || !program) return;
    setToast("PDF/A hazırlanıyor…");
    try {
      const [{ sheetsToPdf, sheetFileName }, { loadPdfAssets }, { zip }] = await Promise.all([import("./geometry/svgpdf"), import("./geometry/pdfassets"), import("./geometry/zip")]);
      const assets = await loadPdfAssets();
      const { sheets, extras } = ruhsatSheetList(view, program, layout);
      const date = todayTR();
      const all = [{ no: "MIM-00", title: "Proje kapağı", svg: coverSVG(program, office, date, sheets, extras) }, ...sheets, ...extras];
      const code = permitInfo(view).projectCode.trim();
      const author = [office.architect, office.office].filter(Boolean).join(" · ") || "Planhane";
      if (kind === "tek") {
        const pdf = await sheetsToPdf(all, assets, { title: `${view.projectName} — ruhsat seti`, author, subject: "Mimari ruhsat projesi", keywords: ["ruhsat", "mimari", code].filter(Boolean) });
        await saveOutput(`${code ? `${code}_MM - ` : ""}${view.projectName} - ruhsat seti (PDF-A)`, "pdf", pdf);
      } else {
        const files = [];
        for (const s of all) files.push({ name: sheetFileName(code, s.no, s.title), data: await sheetsToPdf([s], assets, { title: `${view.projectName} — ${s.no} ${s.title}`, author, subject: "Mimari ruhsat projesi" }) });
        await saveOutput(`${code ? `${code}_MM - ` : ""}${view.projectName} - paftalar (PDF-A)`, "zip", zip(files));
      }
      setToast(kind === "tek" ? "Ruhsat seti PDF/A-2b olarak kaydedildi." : `${all.length} pafta ayrı PDF/A-2b dosyası olarak (ZIP) kaydedildi.`);
    } catch (e) {
      setToast(`PDF/A üretilemedi: ${(e as Error).message}`);
    }
  };
  const savePDF = async (mode: "set" | "sunum" | "maliyet" = "set") => {
    if (!view) return;
    setPrintMode(mode);
    // yazdırma içeriğinin (çizim seti / müşteri sunumu) ekrana işlenmesini bekle
    await new Promise((r) => setTimeout(r, 120));
    if (desktop) {
      const r = await desktop.savePDF(view.projectName, `${view.projectName} - ${mode === "sunum" ? "musteri sunumu" : mode === "maliyet" ? "maliyet raporu" : "ruhsat seti"}`);
      if (r.saved) setToast(`PDF kaydedildi: ${r.path}`);
    } else window.print();
  };

  return (
    <div className={`app ${DEMO ? "demo" : ""} panel-${panel}`}>
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            <svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 21V9l9-6 9 6v12h-6v-7H9v7z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
          </span>
          Planhane
        </div>
        <div className="project-picker">
          <select value={project.id} onChange={(e) => setActiveId(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.title}</option>
            ))}
          </select>
          <button className="btn ghost small" onClick={addProject}>+ Yeni görüşme</button>
          <button className="btn ghost small" onClick={deleteProject}>Sil</button>
          <span className="sep" />
          <button className="btn ghost small" onClick={openProjectFile} title="Ctrl+O">Aç…</button>
          <button className="btn ghost small" onClick={() => saveProjectFile()} title="Ctrl+S">Kaydet</button>
          <button className="btn ghost small" onClick={() => setShowVersions(true)} title="Ekipteki ortak sürümler ve geri alma geçmişi; iki sürümü karşılaştır">Sürümler{project.team ? ` · s${project.team.head}` : ""}</button>
          <input ref={fileInput} type="file" accept=".planhane,.mimarnot,.json" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) importProject(await f.text());
            e.target.value = "";
          }} />
        </div>
        {DEMO && <span className="badge">Demo · örnek proje, indirme ve sesli dikte tam sürümde</span>}
        {apiInfo && !apiInfo.ok && !CLOUD && <span className="badge warn">API sunucusu yok · örnek proje ve elle düzenleme çalışır</span>}
        {apiInfo?.ok && !apiInfo.hasKey && !CLOUD && (
          <button className="badge warn as-button" onClick={() => (desktop || STANDALONE) && setShowSettings(true)}>
            {desktop || STANDALONE ? "Claude API anahtarı girilmedi · Ayarlar" : "ANTHROPIC_API_KEY tanımlı değil"}
          </button>
        )}
        <span className="spacer" />
        {!owner && !DEMO && (
          <div className="panel-switch" role="group" aria-label="Panel">
            <button className={!simple ? "active" : ""} onClick={() => setPanelPref("pro")} title="Mimar ve ofisler için: CAD çizim, DXF/IFC, ruhsat seti, denetim, imar">Profesyonel</button>
            <button className={simple ? "active" : ""} onClick={() => setPanelPref("ev")} title="Ev sahipleri için sade panel: adım adım sorular, planlar, 3D gezinti, maliyet. Mimarlar müşterisine bu görünümle sunum yapabilir.">Bireysel</button>
          </div>
        )}
        {owner && <span className="badge panel-badge">Ev sahibi paneli</span>}
        <UpdateButton onMessage={setToast} />
        {CLOUD && !simple && <button className="btn ghost small" onClick={() => setShowOffice(true)} title="Müşteriler, tahsilatlar, giderler ve dosyalar">Ofis</button>}
        {CLOUD && !simple && <button className="btn ghost small" onClick={() => setShowTeam(true)} title="Ofisinizdeki mimarlarla ortak projeler ve sürümler">Ekip</button>}
        {CLOUD && <AccountChip me={me} onClick={() => setAccount({})} />}
        {desktop && <button className="btn ghost small" onClick={() => desktop!.openFolder(program?.projectName || project.title)}>Çıktı klasörü</button>}
        <button className="btn ghost small" onClick={() => setShowSettings(true)}>Ayarlar</button>
      </header>
      {showOffice && (
        <OfficeDialog onClose={() => setShowOffice(false)} onAccount={() => { setShowOffice(false); setAccount({}); }}
          projects={projects.map((p) => ({ id: p.id, title: p.title }))} onOpenProject={setActiveId} />
      )}
      {showTeam && <TeamDialog onClose={() => setShowTeam(false)} onAccount={() => { setShowTeam(false); setAccount({}); }} onOpen={openTeamProject} />}
      {showVersions && <VersionsDialog project={project} onApply={update} onClose={() => setShowVersions(false)} />}
      {account && <AccountDialog reason={account.reason} onClose={() => setAccount(null)} />}
      {showShare && program && <ShareDialog program={program} projectId={project.id} onClose={() => setShowShare(false)} />}
      {showSettings && <SettingsDialog onOffice={setOffice} onClose={() => { setShowSettings(false); refreshHealth(); }} />}
      {toast && <div className="toast" role="status">{toast}</div>}

      <div className={`layout ${tab === "cad" && !simple && !showNotes ? "wide" : ""}`}>
        <aside className="notes">
          <div className="notes-head">
            <h2>{simple ? "Evinizi anlatın" : "Görüşme notları"}</h2>
            {desktop ? (
              <span className="muted small" title="Windows'un yerleşik sesli yazması, imleç not alanındayken çalışır">Sesle yazmak için <kbd>Win</kbd> + <kbd>H</kbd></span>
            ) : dictation.supported && (
              <button className={`btn mic ${dictation.listening ? "on" : ""}`} onClick={dictation.toggle} title="Türkçe sesli dikte">
                <span className="dot" /> {dictation.listening ? "Dinleniyor… durdur" : "Sesle yaz"}
              </button>
            )}
          </div>
          {!DEMO && !simple && <MeetingRecorder projectName={program?.projectName || project.title} onAppend={(text) => setProjects((list) => list.map((p) => (p.id === project.id ? { ...p, notes: (p.notes.trimEnd() + text).replace(/^\s+/, ""), updatedAt: Date.now() } : p)))} />}
          {simple && (wizard || !project.notes.trim()) && !program && (wizard
            ? <HomeWizard brief={project.brief ?? {}} onClose={() => setWizard(false)}
                onApply={(notes, brief) => { update({ notes: (project.notes.trim() ? project.notes.trimEnd() + " " : "") + notes, brief }); setWizard(false); setToast("Cevaplarınız notlara eklendi. İsterseniz düzenleyin, sonra \"Evimi tasarla\"ya basın."); }} />
            : <button className="btn wizard-open" onClick={() => setWizard(true)}>Soruları adım adım cevapla</button>)}
          <textarea
            value={project.notes + (dictation.interim ? " " + dictation.interim : "")}
            onChange={(e) => update({ notes: e.target.value })}
            placeholder={simple
              ? "Hayalinizdeki evi kendi cümlelerinizle yazın ya da sesle anlatın.\n\nÖr: 2 katlı bahçeli bir ev istiyoruz, 3 yatak odası olsun, mutfak salona açılsın, salondan bahçeye çıkılsın, arsamız 500 m²…"
              : "Müşterinin anlattıklarını olduğu gibi yazın ya da sesle dikte edin.\n\nÖr: 2 katlı ev, 3 yatak odası, açık mutfak, bahçeye bakan salon, 400 m² arsa, TAKS 0.30…"}
          />
          <BriefPanel
            brief={project.brief ?? {}}
            images={project.refImages ?? []}
            onBrief={(b) => update({ brief: b })}
            onImages={(imgs) => update({ refImages: imgs })}
            onError={setError}
          />
          {!DEMO && (
            <RenovationCard existing={project.existing} program={program} reno={project.reno} busy={busy} hasRefs={(project.refImages?.length ?? 0) > 0}
              onExtract={() => void runReno("existing")}
              onUseCurrent={() => { if (program) { update({ existing: structuredClone(program) }); setToast("Ekrandaki proje mevcut durum olarak kaydedildi."); } }}
              onPropose={(r) => void runReno(r.mode, r)}
              onReno={(r) => update({ reno: r })}
              onCompare={() => setTab("compare")}
              onClear={() => { update({ existing: null }); if (tab === "compare") setTab("plan"); }} />
          )}
          <div className="actions">
            <button className="btn primary" disabled={busy || !canGenerate} onClick={() => run("new")}>
              {busy ? "Planhane programı çıkarıyor…" : simple ? "Evimi tasarla" : "Proje üret"}
            </button>
            {program && (
              <button className="btn" disabled={busy || !canGenerate} onClick={() => run("update")} title="Mevcut programı koruyarak notlardaki değişiklikleri uygula">
                Notlarla güncelle
              </button>
            )}
          </div>
          {busy && (
            <div className="busy-row">
              <div className="progress"><div /></div>
              <button className="btn small stop" onClick={stop} title="Üretimi iptal et">■ Durdur</button>
            </div>
          )}
          {error && <div className="error">{error}</div>}
          {genInfo && genInfo.warnings.length > 0 && (
            <div className="warn-box">
              <b>Yapay zekâ yanıtında onarılanlar</b>
              <ul>{genInfo.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}
          {genInfo?.hasRaw && (error || genInfo.warnings.length > 0) && (
            <button className="link small" onClick={() => download(`planhane-yaniti-${new Date(lastGen.at).toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`, JSON.stringify(lastGen.raw, null, 2), "application/json")}>
              Ham yapay zekâ yanıtını indir (hata bildirimi için)
            </button>
          )}
          {program && <RevisionBox busy={busy} history={project.history ?? []} onRevise={revise} onUndo={undo} />}
          <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
            <button className="link" onClick={loadSample}>Örnek görüşme: villa</button>
            <button className="link" onClick={loadSiteSample}>Örnek görüşme: 4 bloklu site</button>
          </div>
          <div className="muted small how">
            Akış: notlar → Planhane yapılandırılmış bina programı çıkarır → plan, kesit, cephe, 3D ve imar kontrolü aynı modelden üretilir. Programı sağdan düzenleyince tüm çizimler anında güncellenir.
          </div>
        </aside>

        <main className="workspace">
          {!view || !layout ? (
            <div className="empty">
              <h1>{simple ? "Hayalinizdeki ev, birkaç dakikada." : "Görüşme notundan çizim setine, tek tuşla."}</h1>
              <p>{simple
                ? <>Soldaki soruları cevaplayın ya da evinizi kendi cümlelerinizle anlatın, sonra <b>Evimi tasarla</b>'ya basın. Beğenmediğiniz yeri revize hakkınızla değiştirebilirsiniz.</>
                : <>Soldaki alana müşterinin isteklerini yazın ya da sesle dikte edin, sonra <b>Proje üret</b>'e basın.</>}</p>
              <ol>
                <li>Planhane notlardan mekân listesi, alanlar, kat dağılımı, imar değerleri, varsayımlar ve müşteriye sorulacak soruları çıkarır.</li>
                <li>Uygulama bu programdan ölçülü kat planlarını, A-A kesitini, dört cepheyi ve 3D modeli üretir.</li>
                <li>Programı düzenleyin, SVG / PNG / DXF / GLB olarak indirin ya da tüm seti PDF olarak yazdırın.</li>
              </ol>
              <div className="row" style={{ gap: 10 }}>
                <button className="btn" onClick={loadSample}>Örnek projeyi aç (villa)</button>
                <button className="btn ghost" onClick={loadSiteSample}>Örnek: 4 bloklu konut sitesi</button>
              </div>
            </div>
          ) : (
            <>
              <nav className="tabs">
                {(simple ? SIMPLE_TABS : project.existing ? [...TABS, { id: "compare" as Tab, label: "Mevcut ↔ Öneri" }] : TABS).map((t) => (
                  <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)}>{t.label}{t.id === "audit" && audit ? ` (${audit.open})` : ""}</button>
                ))}
                <span className="spacer" />
                {simple ? (
                <div className="export">
                  {!isNative() && <button className="btn small primary-outline" onClick={() => void savePDF("sunum")} title="Evinizin planları, görünüşleri, mekân listesi ve yaklaşık maliyeti tek PDF'te">Evimin dosyası (PDF)</button>}
                  {CLOUD && <button className="btn small" onClick={() => setShowShare(true)} title="Ailenize ya da mimarınıza salt okunur bağlantı gönderin">Paylaş</button>}
                </div>
                ) : (
                <div className="export">
                  <select className="unit" value={dxfUnit} onChange={(e) => setDxfUnit(e.target.value as DxfUnit)} title="DXF çizim birimi">
                    <option value="cm">cm</option>
                    <option value="m">m</option>
                    <option value="mm">mm</option>
                  </select>
                  <select className="unit" value={dxfLayers} onChange={(e) => setDxfLayers(e.target.value as DxfLayerScheme)} title="DXF katman adları: Dijital Proje Yönetmeliği EK-4 (MM-DUVA-KES …) ya da Planhane (A-DUVAR …)">
                    <option value="ek4">EK-4</option>
                    <option value="planhane">A-…</option>
                  </select>
                  <button className="btn small primary-outline" onClick={sendToAutoCAD} title="Planlar, kesit, 4 cephe ve vaziyet planı tek DXF dosyasında">
                    {desktop ? "AutoCAD'de aç" : "DXF (AutoCAD)"}
                  </button>
                  <button className="btn ghost small" onClick={() => saveOutput(view.projectName, "ifc", buildIFC(layout, view, office.architect))} title="IFC4 BIM modeli: katlar, duvarlar, kapı/pencere, döşeme ve mahaller (Revit, ArchiCAD, BricsCAD)">IFC (BIM)</button>
                  <button className="btn ghost small" onClick={() => saveOutput(`${program!.projectName}-program`, "json", JSON.stringify(program, null, 2))}>JSON</button>
                  <details className="pdf-pop">
                    <summary className="btn small">Ruhsat seti (PDF)</summary>
                    <div className="pdf-menu">
                      <button className="btn small" onClick={() => void savePdfA("tek")} title="Tek dosya, PDF/A-2b (Dijital Proje Yönetmeliği teslim biçimi): gömülü font, sRGB, vektörel">Tek dosya (PDF/A)</button>
                      <button className="btn small" onClick={() => void savePdfA("ayri")} title="Her pafta ayrı PDF/A-2b dosyası, {proje kodu}_MM-01_VAZIYET-PLANI.pdf adlarıyla, ZIP içinde">Paftalar ayrı ayrı (PDF/A, ZIP)</button>
                      {!isNative() && <button className="btn small ghost" onClick={() => void savePDF("set")} title="MIM-00 kapak, vaziyet, imar özeti, planlar, kesit, görünüşler, detaylar ve çizelgeler; tarayıcının yazdırma penceresiyle">Yazdır</button>}
                    </div>
                  </details>
                  {!isNative() && <button className="btn small" onClick={() => void savePDF("sunum")} title="Müşteriye verilecek sunum: kapak, proje özeti, mekân listesi, renkli planlar, cepheler ve yaklaşık maliyet">Müşteri sunumu (PDF)</button>}
                  {CLOUD && <button className="btn small" onClick={() => setShowShare(true)} title="Müşterinize salt okunur bağlantı gönderin: sunum turunu izler, odaları gezer, plan üstüne yorum bırakır">Müşteriyle paylaş</button>}
                </div>
                )}
              </nav>
              <div className="tab-body">
                {multi && (
                  <div className="block-tabs">
                    <span className="muted small">Blok:</span>
                    {program!.blocks!.map((b, i) => (
                      <button key={i} className={blockSel === i ? "active" : ""} onClick={() => { setBlockIdx(i); setFloorIdx(0); }}>{b.name}</button>
                    ))}
                    <span className="muted small">Planlar, kesit, cephe, DXF ve IFC seçili bloğa aittir; vaziyet planı, 3D ve alan tablosu tüm siteyi gösterir.</span>
                  </div>
                )}
                {tab === "program" && <RequirementsCard program={program!} brief={project.brief} busy={busy} onFix={(t) => void revise(t)} />}
                {tab === "program" && !simple && (multi ? <BlocksEditor program={program!} blockIndex={blockSel} onChange={setProgram} /> : <ProgramEditor program={view} layout={layout} onChange={setView} />)}
                {tab === "plan" && (
                  <>
                    <VariantPicker program={view} onChange={setView} />
                    <StylePicker program={view} apartment={layout.apartment} onChange={setView} />
                    {!layout.apartment && !simple && <MassingPicker program={view} layout={layout} onChange={setView} />}
                    <div className="subtabs">
                      {layout.floors.map((f, i) => (
                        <button key={f.level} className={floorIdx === i ? "active" : ""} onClick={() => setFloorIdx(i)}>{f.name}</button>
                      ))}
                      <span className="spacer" />
                      {!simple && <button className={showMep ? "active" : ""} onClick={() => setShowMep(!showMep)} title="Islak hacim şaftları, pis su / temiz su hatları, elektrik panosu ve kombi (avan şema)">Tesisat şeması</button>}
                      <button className={showSmart ? "active" : ""} onClick={() => setShowSmart(!showSmart)} title="Youvam akıllı ev ön planındaki cihazları (anahtar, perde motoru, sensörler, kilit, interkom, panel) plan üstünde göster">Akıllı ev</button>
                      {!simple && <button className={showMarks ? "active" : ""} onClick={() => { setShowMarks(!showMarks); setFocus(null); }} title="Denetimde bulunan sorunları bu katta daireyle göster">Denetim işaretleri</button>}
                      <button className={noting ? "active" : ""} onClick={() => { setNoting(!noting); setEditPlan(false); }} title="Plana nokta ya da çerçeve not bırak; sonra Planhane hepsini sırayla düzeltsin">
                        {noting ? "Not bırakmayı bitir" : simple ? "📌 Değişiklik iste" : "📌 Not bırak"}{planNotes.filter((n) => !n.done).length ? ` (${planNotes.filter((n) => !n.done).length})` : ""}
                      </button>
                      {!simple && <button className={editPlan ? "active" : ""} onClick={() => { setEditPlan(!editPlan); setNoting(false); }} title="Oda sınırlarını ve hol bandını sürükleyerek değiştir">
                        {editPlan ? "Düzenlemeyi bitir" : "✎ Sınırları düzenle"}
                      </button>}
                      {!simple && <button onClick={() => setTab("cad")} title="Planı CAD ekranında çizin ve düzenleyin: duvar, kapı, pencere, ölçü, yazı, tarama, katmanlar">CAD'de düzenle</button>}
                      {(view.design?.cols || view.design?.frontDepth != null) && (
                        <button onClick={() => setView({ ...view, design: { variant: view.design?.variant, massing: view.design?.massing } })} title="Elle yapılan sınır değişikliklerini geri al">Otomatiğe dön</button>
                      )}
                    </div>
                    {focus && <div className="muted small" style={{ marginBottom: 8 }}>⌖ {focus.text} <button className="link" onClick={() => setFocus(null)}>İşareti kaldır</button> · <button className="link" onClick={() => setTab("audit")}>Denetime dön</button></div>}
                    {showMep && (
                      <div className="mep-legend">
                        <span><i style={{ borderTop: "2px dashed #8d5b3a" }} />Pis su</span>
                        <span><i style={{ borderTop: "2px solid #2f7fd8" }} />Temiz su</span>
                        <span>⊠ Şaft</span><span style={{ color: "#b45309" }}>▬ Elektrik panosu</span><span style={{ color: "#c0392b" }}>Ⓚ Kombi</span>
                        <span>Avan şemadır; kesin güzergâh tesisat projesinde belirlenir. DXF'te P-SAFT, P-PIS-SU, P-TEMIZ-SU, E-PANO katmanlarında (kapalı gelir).</span>
                      </div>
                    )}
                    {showSmart && <SmartLegend markers={smartMk} level={(layout.floors[floorIdx] ?? layout.floors[0]).level} />}
                    {noting && <div className="muted small" style={{ marginBottom: 8 }}>Bir noktaya tıklayın ya da bir bölgeyi sürükleyip çerçeveleyin, ne değişmesini istediğinizi yazın (Enter). Notlar aşağıda listelenir; <b>Notları uygula</b> ile Planhane hepsini sırayla düzeltir.</div>}
                    {editPlan && <div className="muted small" style={{ marginBottom: 8 }}>Turuncu kesikli çizgileri sürükleyin: dikey olanlar yan yana odaların sınırı, yatay olan hol bandının yeri (tüm katlarda birlikte kayar). 5 cm adımla oturur.</div>}
                    <SvgSheet
                      svg={planSVG(layout, layout.floors[floorIdx] ?? layout.floors[0], view, {
                        flag: flagged,
                        mep: showMep,
                        smart: showSmart ? smartMk : undefined,
                        marks: (() => {
                          const lv = (layout.floors[floorIdx] ?? layout.floors[0]).level;
                          const color = (i: AuditItem) => (i.severity === "hata" ? "#c0392b" : i.severity === "uyari" ? "#d97706" : "#2d5a8a");
                          const list = showMarks ? (audit?.items ?? []).filter((i) => i.at && i.level === lv && i.severity !== "oneri") : [];
                          const marks = list.map((i) => ({ ...i.at!, color: color(i), active: focus?.id === i.id }));
                          if (focus?.at && focus.level === lv && !list.some((i) => i.id === focus.id)) marks.push({ ...focus.at, color: color(focus), active: true });
                          return marks;
                        })(),
                      })}
                      name={`${view.projectName}-${layout.floors[floorIdx]?.name}`}
                      overlay={editPlan ? <PlanEditOverlay L={layout} floor={layout.floors[floorIdx] ?? layout.floors[0]} program={view} onChange={setView} /> : (() => {
                        const fl = layout.floors[floorIdx] ?? layout.floors[0];
                        const pins = planNotes.map((n, i) => ({ n, i })).filter(({ n }) => n.level === fl.level)
                          .map(({ n, i }) => ({ id: n.id, n: i + 1, x: n.x, y: n.y, w: n.w, h: n.h, done: n.done, color: n.from ? "#7048e8" : undefined, title: `${n.from ? n.from + ": " : ""}${n.text}` }));
                        return (pins.length || noting) ? (
                          <PinOverlay L={layout} floor={fl} pins={pins} placing={noting} active={activeNote} onPick={setActiveNote}
                            onSave={(p, text) => setPlanNotes([...planNotes, { id: newNoteId(), level: fl.level, ...p, text, at: Date.now() }])} />
                        ) : undefined;
                      })()}
                    />
                    {(noting || planNotes.length > 0) && (
                      <PlanNotesCard L={layout} notes={planNotes} busy={busy} active={activeNote} onChange={setPlanNotes} onApply={(o) => void applyNotes(o)}
                        onImport={CLOUD ? () => void importComments() : undefined}
                        onLocate={(n) => { setActiveNote(n.id); const i = layout.floors.findIndex((f) => f.level === n.level); if (i >= 0) setFloorIdx(i); }} />
                    )}
                    {(() => {
                      const fl = layout.floors[floorIdx] ?? layout.floors[0];
                      const here = issues.filter((i) => !i.soft && i.floor === fl.name);
                      return here.length > 0 ? (
                        <section className="card bad">
                          <h3>Bu katta asgari ölçü uyarısı ({here.length})</h3>
                          <IssueList items={here} />
                          <button className="link" onClick={() => setTab("areas")}>Tüm uyarılar ve alan tablosu →</button>
                        </section>
                      ) : null;
                    })()}
                    {!simple && <AdjacencyCard program={view} layout={layout} />}
                  </>
                )}
                {tab === "cad" && !simple && (
                  <>
                    <button className="link small cad-notes-toggle" onClick={() => setShowNotes(!showNotes)}>{showNotes ? "◂ Notları gizle (geniş çizim alanı)" : "▸ Görüşme notlarını göster"}</button>
                    <CadEditor L={layout} program={view} onChange={setView} />
                  </>
                )}
                {tab === "section" && <SvgSheet svg={sectionSVG(layout, view)} name={`${view.projectName}-kesit-AA`} />}
                {tab === "elevation" && (
                  <>
                    <div className="subtabs">
                      {(Object.keys(FACADE_NAMES) as Facade[]).map((f) => (
                        <button key={f} className={facade === f ? "active" : ""} onClick={() => setFacade(f)}>{FACADE_NAMES[f]}</button>
                      ))}
                    </div>
                    <SvgSheet svg={elevationSVG(layout, view, facade)} name={`${view.projectName}-${FACADE_NAMES[facade]}`} />
                  </>
                )}
                {tab === "3d" && <ThreeView layout={layout} program={view} audit={audit} credits={[office.office || office.architect, office.office ? office.architect : "", office.contact].filter(Boolean)} refImages={project.refImages ?? []} onSettings={() => setShowSettings(true)} onChange={DEMO ? undefined : setView} />}
                {tab === "compare" && project.existing && program && <ComparePanel existing={project.existing} proposal={program} reno={project.reno ?? { mode: "tadilat" }} onReno={(r) => update({ reno: r })} />}
                {tab === "sheets" && <SheetsPanel program={view} layout={layout} />}
                {tab === "zoning" && <ZoningPanel program={view} layout={layout} onChange={setView} />}
                {tab === "areas" && <AreasPanel program={view} layout={layout} onPrintCost={isNative() ? undefined : () => void savePDF("maliyet")} />}
                {tab === "audit" && audit && (
                  <AuditPanel
                    audit={audit}
                    onLocate={(it) => {
                      const i = layout.floors.findIndex((f) => f.level === it.level);
                      if (i >= 0) setFloorIdx(i);
                      setFocus(it);
                      setTab("plan");
                    }}
                  />
                )}
              </div>
              {printMode === "maliyet" ? <CostReportPrint view={view} root={program!} layout={layout} office={office} /> : printMode === "sunum" ? <Presentation program={view} root={program!} layout={layout} office={office} /> : <PrintSet program={view} root={program!} layout={layout} office={office} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

/** Yalnızca yazdırırken görünen ruhsat / çizim seti (tarayıcıdan PDF olarak kaydedilir).
 *  Ruhsat sırası: MIM-00 kapak, vaziyet, imar özeti, kat planları, kesit, görünüşler, detaylar, çizelgeler; ardından ekler (analiz). */
function PrintSet({ program, root, layout, office }: { program: Program; root: Program; layout: ReturnType<typeof buildLayout>; office: OfficeInfo }) {
  const { sheets, extras } = useMemo(() => ruhsatSheetList(program, root, layout), [program, root, layout]);
  const units = isMultiBlock(root) ? unitCounts(root) : [];
  const k = permitInfo(root);
  const z = root.zoning;
  const ref = useRef<HTMLDivElement>(null);
  const cell = (v: string | null | undefined) => (v ? v : <span className="eksik-text">EKSİK</span>);
  return (
    <div className="print-set" ref={ref}>
      <div className="print-cover ruhsat-kapak">
        <div className="kapak-no">MIM-00 · Proje kapağı</div>
        <h1>{root.projectName}</h1>
        <p className="kapak-sub">Mimari proje · {root.buildingType}</p>
        <table className="kunye">
          <tbody>
            <tr><th>Yapı sahibi</th><td>{cell(root.clientName)}</td><th>Proje kodu</th><td>{k.projectCode || "—"}</td></tr>
            <tr><th>İl / İlçe</th><td>{cell([k.il, k.ilce].filter(Boolean).join(" / "))}</td><th>Mahalle</th><td>{cell(k.mahalle)}</td></tr>
            <tr><th>Pafta</th><td>{cell(k.pafta)}</td><th>Ada / Parsel</th><td>{cell(k.ada && k.parsel ? `${k.ada} / ${k.parsel}` : "")}</td></tr>
            <tr><th>Yapı nizamı</th><td>{z?.order || "—"}</td><th>Yönetmelik</th><td>{k.regulation.name}</td></tr>
            <tr><th>TAKS / KAKS</th><td>{z?.taks ?? "EKSİK"} / {z?.kaks ?? "EKSİK"}</td><th>Hmax / Kat</th><td>{z?.hmax != null ? `${z.hmax} m` : "—"} / {z?.maxFloors ?? "—"}</td></tr>
            <tr><th>Proje müellifi</th><td colSpan={3}>{[office.architect, office.regNo && `Oda sicil no ${office.regNo}`, office.office, office.contact].filter(Boolean).join(" · ") || <span className="eksik-text">EKSİK (Ayarlar &gt; Ofis bilgileri)</span>}</td></tr>
            <tr><th>Tarih</th><td colSpan={3}>{todayTR()}</td></tr>
          </tbody>
        </table>
        {units.length > 0 && (
          <>
            <h3>Daire listesi ({units.reduce((s, u) => s + u.count, 0)} daire, {root.blocks!.length} blok)</h3>
            <ul>{units.map((u) => <li key={u.type}>{u.type}: {u.count} adet · {u.area.toFixed(0)} m² net · {[...u.blocks].join(", ")}</li>)}</ul>
          </>
        )}
        <h3>Pafta listesi</h3>
        <ol className="pafta-listesi">
          <li><b>MIM-00</b> Proje kapağı</li>
          {sheets.map((s) => <li key={s.no}><b>{s.no}</b> {s.title}</li>)}
          {extras.length > 0 && <li><b>EK</b> Tasarım analizleri ({extras.length} pafta)</li>}
        </ol>
        <p className="small">Avan / ruhsat projesi taslağıdır: ölçüler program alanlarından otomatik türetilmiştir, yönetmelik denetimi yardımcı bilgidir. Projenin mevzuata uygunluğundan proje müellifi sorumludur.</p>
      </div>
      {sheets.map((s) => (
        <div className="print-sheet" key={s.no} dangerouslySetInnerHTML={{ __html: s.svg }} />
      ))}
      {extras.map((s) => (
        <div className="print-sheet" key={s.no} dangerouslySetInnerHTML={{ __html: s.svg }} />
      ))}
    </div>
  );
}

/** Müşteri sunumu: yalnızca yazdırırken görünür (kapak, özet, mekân listesi, planlar, cepheler, yaklaşık maliyet). */
function Presentation({ program, root, layout, office }: { program: Program; root: Program; layout: ReturnType<typeof buildLayout>; office: OfficeInfo }) {
  const { rows, total } = areaTable(layout);
  const cr = useMemo(() => costReport(costBlocksOf(program, layout), loadCostSettings()), [program, layout]);
  const multi = isMultiBlock(root);
  const tl = (v: number) => (Math.round(v / 10000) * 10000).toLocaleString("tr-TR") + " ₺";
  const facades = Object.keys(FACADE_NAMES) as Facade[];
  return (
    <div className="print-set sunum">
      <div className="sunum-cover">
        <div className="sunum-cover-text">
          <div className="sunum-office">{office.office || office.architect || "Mimarlık Ofisi"}</div>
          <h1>{root.projectName}</h1>
          <p className="sunum-sub">{[root.buildingType, root.clientName].filter(Boolean).join(" · ")}</p>
          <p>{root.summary}</p>
          <p className="small">Ön tasarım sunumu · {todayTR()}</p>
        </div>
        <div className="sunum-cover-img" dangerouslySetInnerHTML={{ __html: elevationSVG(layout, program, "front") }} />
      </div>
      <div className="sunum-page">
        <h2>Proje özeti</h2>
        <div className="sunum-stats">
          <div><b>{layout.floors.length}</b><span>kat</span></div>
          <div><b>{Math.round(total.net)} m²</b><span>net alan</span></div>
          <div><b>{Math.round(total.gross)} m²</b><span>brüt alan</span></div>
          <div><b>{Math.round(total.outdoor)} m²</b><span>balkon ve teras</span></div>
          <div><b>{root.site.width} × {root.site.depth} m</b><span>arsa</span></div>
        </div>
        <p>{root.style}</p>
        <div className="sunum-cols">
          {layout.floors.map((f, i) => (
            <div key={f.level}>
              <h3>{f.name} · {Math.round(rows[i].net)} m²</h3>
              <ul>
                {f.rooms.filter((r) => r.type !== "merdiven" && !r.void).map((r) => <li key={r.id}><span>{r.unit ? `${r.unit} · ` : ""}{r.name}</span><span>{(r.rect.w * r.rect.h).toFixed(1)} m²</span></li>)}
                {f.outdoor.map((o, k) => <li key={"o" + k}><span>{o.name}</span><span>{o.area.toFixed(1)} m²</span></li>)}
              </ul>
            </div>
          ))}
        </div>
        {multi && <p className="small">Mekân listesi {root.blocks![root.blockIndex ?? 0]?.name} içindir; site {root.blocks!.length} bloktan oluşur.</p>}
      </div>
      {layout.floors.map((f) => <div className="print-sheet" key={f.level} dangerouslySetInnerHTML={{ __html: planSVG(layout, f, program) }} />)}
      <div className="sunum-page">
        <h2>Cepheler</h2>
        <div className="sunum-grid">{facades.map((f) => <div key={f} dangerouslySetInnerHTML={{ __html: elevationSVG(layout, program, f) }} />)}</div>
      </div>
      <div className="print-sheet" dangerouslySetInnerHTML={{ __html: sectionSVG(layout, program) }} />
      <div className="print-sheet" dangerouslySetInnerHTML={{ __html: sitePlanSVG(layout, program) }} />
      <div className="sunum-page">
        <h2>Yaklaşık yapım maliyeti{multi ? ` · ${root.blocks!.length} blok` : ""}</h2>
        <table className="sunum-table">
          <tbody>
            {cr.groups.map((g) => <tr key={g.group}><td>{g.group}</td><td>{tl(g.total)}</td></tr>)}
            {cr.contingency > 0 && <tr><td>Öngörülmeyen ve genel giderler</td><td>{tl(cr.contingency)}</td></tr>}
            <tr className="sum"><td>Toplam (yaklaşık)</td><td>{tl(cr.low)} – {tl(cr.high)}</td></tr>
          </tbody>
        </table>
        <p className="small">Ön tasarım aşamasındaki metrajdan hesaplanmış yaklaşık değerdir; KDV, arsa, proje ve harç bedelleri, peyzaj ve mobilya dahil değildir. Kesin maliyet uygulama projesi ve güncel tekliflerle belirlenir.</p>
        {root.openQuestions.length > 0 && (<><h2>Birlikte netleştireceğimiz konular</h2><ul className="sunum-list">{root.openQuestions.map((q, i) => <li key={i}>{q}</li>)}</ul></>)}
        <h2>Sonraki adımlar</h2>
        <ol className="sunum-list"><li>Bu sunum üzerindeki görüş ve değişiklik isteklerinizin alınması</li><li>Ön tasarımın onaylanması ve avan projenin hazırlanması</li><li>Statik, mekanik ve elektrik projeleriyle birlikte ruhsat projesi</li><li>Uygulama projesi ve detaylar</li></ol>
        <p className="sunum-contact">{[office.office, office.architect, office.regNo && `Sicil ${office.regNo}`, office.contact].filter(Boolean).join(" · ")}</p>
      </div>
    </div>
  );
}
