import { useState } from "react";
import { useLocale, useT, type MessageKey } from "../i18n";
import {
  AGENT_PROMPTS,
  PROMPT_GROUPS,
  PROMPT_PLACEHOLDERS,
  promptTemplateFor,
  renderPrompt,
} from "../prompts";
import type { PromptGroup, PromptKind, PromptVars, ReviewVars } from "../prompts";
import { clearPromptOverride, readPromptOverride, writePromptOverride } from "../storage";
import { CopyButton } from "./CopyButton";
import { Modal } from "./Modal";
import { ViewToggle } from "./ViewToggle";

const GROUP_LABEL_KEY: Record<PromptGroup, MessageKey> = {
  reply: "agentPrompts.groupReply",
  review: "agentPrompts.groupReview",
};

const KIND_LABEL_KEY: Record<PromptKind, MessageKey> = {
  reply: "agentPrompts.kindReply",
  review: "agentPrompts.kindCorrectness",
  "review:security": "agentPrompts.kindSecurity",
  "review:design": "agentPrompts.kindDesign",
  "review:tests": "agentPrompts.kindTests",
};

type ByKind<T> = Record<PromptKind, T>;

// Held per kind, not for the shown prompt alone, so switching prompts mid-edit keeps the other's work.
interface EditorState {
  saved: ByKind<string | null>;
  // Only holds explicit edits; undefined falls back to saved or the active locale's built-in template.
  drafts: Partial<ByKind<string>>;
}

function loadEditorState(repo: string): EditorState {
  const saved = {} as ByKind<string | null>;
  for (const p of AGENT_PROMPTS) {
    saved[p.kind] = readPromptOverride(repo, p.kind);
  }
  return { saved, drafts: {} };
}

function firstKindOf(group: PromptGroup): PromptKind {
  return (AGENT_PROMPTS.find((p) => p.group === group) ?? AGENT_PROMPTS[0]).kind;
}

// Remembered per group, so coming back to "Do a review" returns to the focus you were reading.
function initialKinds(): Record<PromptGroup, PromptKind> {
  const out = {} as Record<PromptGroup, PromptKind>;
  for (const g of PROMPT_GROUPS) out[g.group] = firstKindOf(g.group);
  return out;
}

export function AgentPromptsModal({
  repo,
  vars,
  onClose,
}: {
  repo: string;
  vars: ReviewVars;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [group, setGroup] = useState<PromptGroup>(PROMPT_GROUPS[0].group);
  const [kinds, setKinds] = useState<Record<PromptGroup, PromptKind>>(initialKinds);
  // Read once at mount; App keys this modal on `repo`, so a switch remounts it.
  const [state, setState] = useState<EditorState>(() => loadEditorState(repo));

  const active = kinds[group];
  const current = AGENT_PROMPTS.find((p) => p.kind === active) ?? AGENT_PROMPTS[0];
  const builtinTemplate = promptTemplateFor(current.kind, locale);
  // The author belongs to the kind on screen, so it's merged here rather than passed in.
  const promptVars: PromptVars = { ...vars, author: current.author };
  const focuses = AGENT_PROMPTS.filter((p) => p.group === group);
  const saved = state.saved[current.kind];
  const draft = state.drafts[current.kind] ?? saved ?? builtinTemplate;
  // Dirty against what Save would replace: a saved prompt reopened unedited has nothing to save.
  const dirty = draft !== (saved ?? builtinTemplate);
  const customised = saved !== null || draft !== builtinTemplate;

  function edit(value: string) {
    setState((s) => ({ ...s, drafts: { ...s.drafts, [current.kind]: value } }));
  }

  function save() {
    writePromptOverride(repo, current.kind, draft);
    setState((s) => {
      const nextDrafts = { ...s.drafts };
      delete nextDrafts[current.kind];
      return { saved: { ...s.saved, [current.kind]: draft }, drafts: nextDrafts };
    });
  }

  function reset() {
    clearPromptOverride(repo, current.kind);
    setState((s) => {
      const nextDrafts = { ...s.drafts };
      delete nextDrafts[current.kind];
      return {
        saved: { ...s.saved, [current.kind]: null },
        drafts: nextDrafts,
      };
    });
  }

  const currentLabel = t(KIND_LABEL_KEY[current.kind]);

  return (
    <Modal
      onClose={onClose}
      title={t("agentPrompts.title")}
      className="modal-md"
      controls={
        <ViewToggle
          ariaLabel={t("agentPrompts.promptAria")}
          value={group}
          onChange={setGroup}
          options={PROMPT_GROUPS.map((g) => ({ value: g.group, label: t(GROUP_LABEL_KEY[g.group]) }))}
        />
      }
      actions={
        <CopyButton
          className="btn copy-btn"
          text={() => renderPrompt(draft, promptVars)}
          idleLabel={t("common.copy")}
          title={t("agentPrompts.copyTitle")}
        />
      }
    >
      {/* One review focus per run, deliberately (see prompts.ts). */}
      {focuses.length > 1 && (
        <div className="modal-subhead">
          <ViewToggle
            ariaLabel={t("agentPrompts.reviewFocusAria")}
            value={active}
            onChange={(kind) => setKinds((k) => ({ ...k, [group]: kind }))}
            options={focuses.map((p) => ({ value: p.kind, label: t(KIND_LABEL_KEY[p.kind]) }))}
          />
          <span className="spacer" />
          <span className="prompt-author">
            {t("agentPrompts.filesFindingsAs")} <code>{current.author}</code>
          </span>
        </div>
      )}
      <textarea
        className="prompt-editor"
        aria-label={t("agentPrompts.editorAria", { label: currentLabel })}
        spellCheck={false}
        value={draft}
        onChange={(e) => edit(e.target.value)}
        data-autofocus
      />
      <div className="modal-foot">
        <p
          className="prompt-hint"
          title={PROMPT_PLACEHOLDERS.map(
            (name) => `{{${name}}} → ${renderPrompt(`{{${name}}}`, promptVars)}`
          ).join("\n")}
        >
          {t("agentPrompts.filledInOnCopy")} {PROMPT_PLACEHOLDERS.map((name) => `{{${name}}}`).join(" ")}
        </p>
        <span className="spacer" />
        {dirty && <span className="prompt-dirty">{t("agentPrompts.unsavedChanges")}</span>}
        <button
          className="btn"
          onClick={reset}
          disabled={!customised}
          title={t("agentPrompts.resetTitle", { label: currentLabel })}
        >
          {t("common.reset")}
        </button>
        <button
          className="btn btn-primary"
          onClick={save}
          disabled={!dirty || draft.trim() === ""}
          title={t("agentPrompts.saveTitle", {
            label: currentLabel,
            repo: repo || t("agentPrompts.thisRepo"),
          })}
        >
          {t("common.save")}
        </button>
      </div>
    </Modal>
  );
}
