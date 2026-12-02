import type { Project, ProjectSection, ProjectShare, ProjectShareMetadata, SectionSnapshotInput } from "./projects-api";

export interface ProjectsPanelApi {
  list(): Promise<Project[]>;
  create(name: string): Promise<Project>;
  rename(projectId: string, name: string): Promise<Project>;
  remove(projectId: string): Promise<void>;
  addSection(projectId: string, input: SectionSnapshotInput): Promise<ProjectSection>;
  removeSection(projectId: string, sectionId: string): Promise<void>;
  reorderSections(projectId: string, sectionIds: string[]): Promise<ProjectSection[]>;
  createShare(projectId: string): Promise<ProjectShare>;
  listShares(projectId: string): Promise<ProjectShareMetadata[]>;
  revokeShare(shareId: string): Promise<void>;
}

export interface ProjectsPanelOptions {
  /** API adapter created by `createProjectsApi` with the app's authenticated fetch. */
  api: ProjectsPanelApi;
  /** Capture a self-contained snapshot from the currently open editor state. */
  captureSnapshot: (project: Project, name: string) => Promise<Omit<SectionSnapshotInput, "name">>;
  /** Open a saved snapshot in the host editor. */
  onOpenSection: (project: Project, section: ProjectSection) => void;
  confirmDelete?: (message: string) => boolean;
  promptName?: (message: string, current?: string) => string | null;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function button(label: string, className = "small"): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  return node;
}

const SHARE_GUIDE_TEXT = "ผู้รับเปิดดู ฟัง และฝึกได้โดยไม่ต้องล็อกอิน · คัดลอกไปบัญชีตัวเองจะได้เสียงที่ยังไม่หมดอายุไปด้วย";

function sectionSummary(section: ProjectSection): string {
  const start = Number.isFinite(section.start_s) ? section.start_s.toFixed(1) : "?";
  const end = Number.isFinite(section.end_s) ? section.end_s.toFixed(1) : "?";
  return `${section.name} · ${start}–${end} วิ`;
}

function sectionAudioBadge(section: ProjectSection): string | null {
  if (section.content?.manual) return "แต่งเอง";
  if (section.audio_available === true) return "มีเสียง";
  if (section.audio_available === false || !section.job_id) return "ไม่มีเสียง/หมดอายุ";
  return null;
}

async function copyShareLink(input: HTMLInputElement): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(input.value);
      return;
    }
  } catch { /* fall through to execCommand fallback */ }
  input.select();
  document.execCommand?.("copy");
}

/** Mounts an isolated projects panel. The caller owns its container and app wiring. */
export function mountProjectsPanel(container: HTMLElement, options: ProjectsPanelOptions): {
  refresh: () => Promise<void>;
  dispose: () => void;
} {
  const root = el("section", "card projects-panel");
  root.setAttribute("aria-label", "โปรเจกต์และท่อนเพลง");
  const heading = el("h2", undefined, "โปรเจกต์เพลง");
  heading.style.margin = "0";
  const status = el("p", "muted");
  status.setAttribute("role", "status");
  const list = el("div");
  const form = el("form", "row");
  const name = el("input");
  name.name = "project-name";
  name.placeholder = "ชื่อเพลงหรือโปรเจกต์";
  name.maxLength = 120;
  name.required = true;
  const createButton = el("button", "primary", "สร้างโปรเจกต์");
  createButton.type = "submit";
  form.append(name, createButton);
  root.append(heading, status, form, list);
  container.append(root);

  let disposed = false;
  let busy = false;
  let projects: Project[] = [];
  const activeShares = new Map<string, ProjectShareMetadata[]>();
  // Keep the bearer link only in tab-scoped storage; management IDs are
  // reloaded from the authenticated server and remain usable in a new session.
  const shares = new Map<string, ProjectShare>();
  const shareStorageKey = "melodify.project-shares.v1";
  try {
    const saved = JSON.parse(sessionStorage.getItem(shareStorageKey) ?? "{}") as Record<string, ProjectShare>;
    for (const [projectId, share] of Object.entries(saved)) {
      if (share && typeof share.id === "string" && typeof share.token === "string") shares.set(projectId, share);
    }
  } catch { /* session storage may be unavailable */ }
  const persistShares = () => {
    try { sessionStorage.setItem(shareStorageKey, JSON.stringify(Object.fromEntries(shares))); }
    catch { /* in-memory controls still work for this page */ }
  };
  const ask = options.promptName ?? ((message: string, current?: string) => window.prompt(message, current));
  const confirm = options.confirmDelete ?? ((message: string) => window.confirm(message));

  const setBusy = (value: boolean) => {
    busy = value;
    root.querySelectorAll("button, input").forEach((control) => {
      (control as HTMLButtonElement | HTMLInputElement).disabled = value;
    });
  };

  async function run(action: () => Promise<void>) {
    if (busy || disposed) return;
    setBusy(true);
    status.textContent = "กำลังบันทึก…";
    status.className = "muted";
    try {
      await action();
      if (!disposed) status.textContent = "";
    } catch (error) {
      if (!disposed) {
        status.textContent = (error as Error).message || "ทำรายการไม่สำเร็จ";
        status.className = "muted err";
      }
    } finally {
      if (!disposed) setBusy(false);
    }
  }

  function render() {
    list.replaceChildren();
    for (const project of projects) {
      const card = el("article", "card");
      card.style.margin = "12px 0 0";
      const top = el("div", "row");
      top.style.marginTop = "0";
      const title = el("strong", undefined, project.name);
      const count = el("span", "muted", `${project.sections.length} ท่อน`);
      const rename = button("เปลี่ยนชื่อ");
      rename.setAttribute("aria-label", `เปลี่ยนชื่อ ${project.name}`);
      rename.onclick = () => {
        const next = ask("ชื่อโปรเจกต์", project.name);
        if (next === null || !next.trim() || next.trim() === project.name) return;
        void run(async () => { await options.api.rename(project.id, next.trim()); await refresh(); });
      };
      const remove = button("ลบ", "small ghost");
      remove.setAttribute("aria-label", `ลบโปรเจกต์ ${project.name}`);
      remove.onclick = () => {
        if (!confirm(`ลบโปรเจกต์ “${project.name}” และท่อนที่บันทึกไว้หรือไม่?`)) return;
        void run(async () => { await options.api.remove(project.id); await refresh(); });
      };
      top.append(title, count, rename, remove);

      const sectionList = el("ol");
      sectionList.style.paddingInlineStart = "24px";
      sectionList.style.margin = "8px 0 0";
      project.sections.forEach((section, index) => {
        const row = el("li", "row");
        row.style.marginTop = "6px";
        const open = button(sectionSummary(section), "ghost");
        open.onclick = () => options.onOpenSection(project, section);
        open.style.marginInlineEnd = "auto";
        const up = button("↑");
        up.disabled = index === 0;
        up.setAttribute("aria-label", `ย้าย ${section.name} ขึ้น`);
        up.onclick = () => moveSection(project, index, -1);
        const down = button("↓");
        down.disabled = index === project.sections.length - 1;
        down.setAttribute("aria-label", `ย้าย ${section.name} ลง`);
        down.onclick = () => moveSection(project, index, 1);
        const del = button("ลบ", "small ghost");
        del.setAttribute("aria-label", `ลบท่อน ${section.name}`);
        del.onclick = () => {
          if (!confirm(`ลบท่อน “${section.name}” หรือไม่?`)) return;
          void run(async () => { await options.api.removeSection(project.id, section.id); await refresh(); });
        };
        const badgeText = sectionAudioBadge(section);
        const badge = badgeText ? el("span", "muted small", badgeText) : null;
        if (badge) row.append(open, badge, up, down, del);
        else row.append(open, up, down, del);
        sectionList.append(row);
      });

      const add = button("บันทึกท่อนจากตัวแก้ไข", "small");
      add.style.marginTop = "10px";
      add.onclick = () => {
        const sectionName = ask("ชื่อท่อนเพลง", "ท่อนใหม่");
        if (sectionName === null || !sectionName.trim()) return;
        void run(async () => {
          const snapshot = await options.captureSnapshot(project, sectionName.trim());
          await options.api.addSection(project.id, { ...snapshot, name: sectionName.trim() });
          await refresh();
        });
      };
      const shareRow = el("div", "row");
      shareRow.style.marginTop = "10px";
      const existingShare = shares.get(project.id);
      const projectShares = activeShares.get(project.id) ?? [];
      const manageableShare = projectShares.find((share) => share.id === existingShare?.id) ?? projectShares[0];
      if (manageableShare) {
        if (existingShare?.id === manageableShare.id && existingShare.token) {
          const link = el("input");
          link.readOnly = true;
          link.value = `${location.origin}/#share=${encodeURIComponent(existingShare.token)}`;
          link.setAttribute("aria-label", `ลิงก์แชร์ ${project.name}`);
          link.style.flex = "1 1 260px";
          link.onclick = () => link.select();
          const copyLink = button("คัดลอกลิงก์", "small");
          copyLink.onclick = () => {
            void copyShareLink(link).then(() => {
              if (!disposed) {
                status.textContent = "คัดลอกลิงก์แชร์แล้ว";
                status.className = "muted";
              }
            });
          };
          shareRow.append(link, copyLink);
        } else {
          shareRow.append(el("span", "muted small", "มีลิงก์แชร์ที่ใช้งานได้ · ลิงก์เดิมไม่พร้อมแสดงในเซสชันนี้"));
        }
        const revoke = button("ยกเลิกลิงก์", "small ghost");
        revoke.onclick = () => {
          if (!confirm(`ยกเลิกลิงก์แชร์ของ “${project.name}” หรือไม่?`)) return;
          void run(async () => {
            // Keep the share ID in session until the server confirms revocation.
            await options.api.revokeShare(manageableShare.id);
            if (shares.get(project.id)?.id === manageableShare.id) shares.delete(project.id);
            persistShares(); await refresh();
          });
        };
        shareRow.append(revoke);
      } else {
        const createShare = button("สร้างลิงก์แชร์", "small");
        createShare.onclick = () => void run(async () => {
          const share = await options.api.createShare(project.id);
          shares.set(project.id, share); persistShares(); render();
          await refresh();
          status.textContent = `สร้างลิงก์แล้ว · ${SHARE_GUIDE_TEXT}`;
        });
        shareRow.append(createShare, el("span", "muted small", SHARE_GUIDE_TEXT));
      }
      card.append(top, sectionList, add, shareRow);
      list.append(card);
    }
    if (!projects.length) list.append(el("p", "muted", "ยังไม่มีโปรเจกต์ สร้างโปรเจกต์เพื่อเก็บท่อนเพลงและ snapshots แยกกัน"));
  }

  async function moveSection(project: Project, index: number, delta: -1 | 1) {
    const ids = project.sections.map((section) => section.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await run(async () => { await options.api.reorderSections(project.id, ids); await refresh(); });
  }

  async function refresh() {
    if (disposed) return;
    try {
      projects = await options.api.list();
      if (disposed) return;
      const listed = await Promise.all(projects.map(async (project) => [project.id, await options.api.listShares(project.id)] as const));
      if (disposed) return;
      activeShares.clear();
      for (const [projectId, projectShareList] of listed) activeShares.set(projectId, projectShareList);
      render();
      if (!busy) status.textContent = "";
    } catch (error) {
      if (!disposed) {
        status.textContent = (error as Error).message || "โหลดโปรเจกต์ไม่สำเร็จ";
        status.className = "muted err";
      }
      throw error;
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const projectName = name.value.trim();
    if (!projectName) return;
    void run(async () => { await options.api.create(projectName); name.value = ""; await refresh(); });
  };

  void refresh().catch(() => {});
  return {
    refresh: () => refresh().catch(() => {}),
    dispose: () => { disposed = true; root.remove(); },
  };
}
