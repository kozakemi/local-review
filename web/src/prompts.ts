import type { Locale } from "./i18n";

export type PromptGroup = "reply" | "review";

export type PromptKind = "reply" | "review" | "review:security" | "review:design" | "review:tests";

// The review-specific values a prompt needs to name — everything App knows.
export interface ReviewVars {
  origin: string;
  reviewId: number;
  headRef: string;
  baseRef: string;
}

// The review's values plus the selected prompt's own `author`; the modal merges the two at copy time.
export interface PromptVars extends ReviewVars {
  author: string;
}

// The copyable agent prompts (AgentPromptsModal). They are templates saved per repo, so volatile values
// stay `{{placeholders}}` filled at copy time — baked in, a saved prompt would carry one review's id and refs.

// `?instructions=true` makes the export carry the agent contract — what to do with each comment and
// how to reply. Restating it here would give it a second author, in another language, to drift from.
const REPLY_TEMPLATE = `This is a code review produced with local-review. Fetch it and follow the "Addressing these comments" section it ends with.

curl -s -X POST '{{origin}}/api/reviews/{{reviewId}}/export.md?instructions=true'

The author on each comment says which lens produced it (correctness, security, design or tests), so weigh a suggestion accordingly.
`;

// One focus per prompt, deliberately: the focuses differ in how the agent traverses the code, and one
// merged brief collapses that into a single cheap pass. Only the brief differs, so head and API block are shared.

const REVIEW_HEAD = `Review the changes branch \`{{headRef}}\` introduces over \`{{baseRef}}\` in this repo, through one specific lens, then file your findings as comments via the local-review API so the human reviewer sees them next to their own.

See exactly what changed:
git diff {{baseRef}}...{{headRef}}
`;

const REVIEW_API = `
# File a comment. Anchor it to the NEW side: the file's post-change path and its
# new-side line range (the server captures the code snippet from that range, so
# you don't send it). Use startLine 0 and endLine 0 for a finding about the file as
# a whole. type is one of: general | bug | suggestion | question | nit. Tag every write with
# "author": "{{author}}", so this pass's findings stay distinct from the other
# review passes and from the coding agent that will address them.
curl -s -X POST {{origin}}/api/reviews/{{reviewId}}/comments \\
  -H 'Content-Type: application/json' \\
  -d '{"filePath": "path/to/file", "startLine": 42, "endLine": 45, "type": "bug", "body": "what is wrong and why", "author": "{{author}}"}'

# Re-read only the threads you started, with any reviewer replies nested under
# each comment's "replies" (JSON). Poll this to continue the conversation.
curl -s '{{origin}}/api/reviews/{{reviewId}}/comments?author={{author}}'

# Reply to a thread (use the comment's "id" from the JSON above).
curl -s -X POST {{origin}}/api/comments/<id>/replies \\
  -H 'Content-Type: application/json' \\
  -d '{"body": "your reply here", "author": "{{author}}"}'

# Resolve a thread once it's addressed or you're satisfied it's a non-issue.
curl -s -X POST {{origin}}/api/comments/<id>/resolved \\
  -H 'Content-Type: application/json' \\
  -d '{"resolved": true}'
`;

// Shared by every focus, after the brief: what a finding may cost the reviewer to read.
const REVIEW_STYLE = `Keep every comment short — a few sentences, one short paragraph at most. State what is wrong and what to do about it, and stop. No preamble, no restating the code you are commenting on, no summary of the file: the reviewer reads these beside the diff, not instead of it. A long comment gets skimmed, which is how a real finding gets missed.
`;

function reviewTemplate(brief: string): string {
  return `${REVIEW_HEAD}\n${brief}\n\n${REVIEW_STYLE}${REVIEW_API}`;
}

const CORRECTNESS_BRIEF = `Your lens is correctness. Hunt for real defects: bugs, broken edge cases, race conditions, missing or wrong error handling, violated invariants, off-by-one and nil/undefined paths. Read the surrounding code and the callers, not just the diff — a changed line usually breaks something the diff doesn't show. Security and test coverage each have their own pass; stay on correctness here.

Favour a few high-confidence findings over noise. For each one, name the input or sequence of events that triggers it — a finding that can't name one is a guess, and it costs the reviewer more to check than it saves.`;

const SECURITY_BRIEF = `Your lens is security. Work from the outside in rather than reading the diff top to bottom: find where this change touches untrusted input — request handlers, CLI arguments, file paths, environment, anything crossing a process, network or trust boundary — and follow each value through the changed code to where it is used.

Look for injection (SQL, shell, HTML/JS, template), path traversal and symlink escapes, missing or wrong authorization checks, secrets reaching logs or error messages, unsafe deserialization, SSRF and unvalidated outbound requests, TOCTOU races, resource exhaustion from unbounded input, and sanitization that a later branch undoes.

Report only what is reachable. For each finding, name the entry point, the path the value takes to get there, and what an attacker gains. An issue with no reachable path is not a finding — drop it rather than hedging it.`;

const DESIGN_BRIEF = `Your lens is design: the shape of the change, not its correctness. Read well outside the diff. How does this codebase already solve this kind of problem, and does the change follow that or invent a parallel way of doing it? Read the repo's own guidance (CLAUDE.md, README, CONTRIBUTING) and judge the change against what it says.

Look for logic sitting in the wrong layer, state duplicated where one source of truth would do, an abstraction that leaks or that earns nothing, a special case that should be general (or a generalisation nobody asked for), names that mislead about what something does, and public surface that will be expensive to change later.

File few findings, and make each one actionable: say what you would do instead and what it buys. An objection with no alternative is not a finding. Most of these are about a file or a module rather than a line, so anchor them as file-level comments (startLine 0, endLine 0) unless one line really is the subject — a design objection pinned to an arbitrary line reads as a nit about that line. Prefer type "suggestion".`;

const TESTS_BRIEF = `Your lens is test coverage. Enumerate the behaviours this change introduces or alters, then find the test covering each one. The gaps are your findings.

Look for new behaviour with no test at all, error and edge paths where only the happy path is exercised, tests that assert on shape (it was called, it returned an object) rather than on behaviour, over-mocked tests that only exercise the mock, and existing tests this change should have updated but didn't. A useful check for a weak test: name a single line you could break in the code under it that would leave it passing.

Point at the specific untested behaviour, not at a file's coverage in general, and say what the missing test should assert. Use type "suggestion" for a missing test and "bug" only where an existing test is actively wrong about what it claims to verify.`;

// `kind` is the storage key, independent of `label` and `author` so renaming either can't orphan a saved template.
// Authors must stay distinct, or two focuses merge into one filter choice and one `?author=` poll.
export const AGENT_PROMPTS: {
  kind: PromptKind;
  group: PromptGroup;
  label: string;
  author: string;
  template: string;
}[] = [
  {
    kind: "reply",
    group: "reply",
    label: "Address the review",
    author: "agent",
    template: REPLY_TEMPLATE,
  },
  {
    kind: "review",
    group: "review",
    label: "Correctness",
    author: "correctness-review-agent",
    template: reviewTemplate(CORRECTNESS_BRIEF),
  },
  {
    kind: "review:security",
    group: "review",
    label: "Security",
    author: "security-review-agent",
    template: reviewTemplate(SECURITY_BRIEF),
  },
  {
    kind: "review:design",
    group: "review",
    label: "Design",
    author: "design-review-agent",
    template: reviewTemplate(DESIGN_BRIEF),
  },
  {
    kind: "review:tests",
    group: "review",
    label: "Tests",
    author: "test-review-agent",
    template: reviewTemplate(TESTS_BRIEF),
  },
];

// The modal's first row; listed rather than derived, since a one-prompt group needs no focus toggle.
export const PROMPT_GROUPS: { group: PromptGroup; label: string }[] = [
  { group: "reply", label: "Address the review" },
  { group: "review", label: "Do a review" },
];

// The placeholders `renderPrompt` substitutes; shown in the editor, since nothing else says which names resolve.
export const PROMPT_PLACEHOLDERS = ["origin", "reviewId", "headRef", "baseRef", "author"] as const;

// Localized prompt templates (zh-CN, ja). All curl commands, URLs, JSON keys, type enum values,
// {{placeholders}}, and the exact "Addressing these comments" section title stay verbatim so agents
// always match the backend/export contract.

const REPLY_TEMPLATE_ZH = `这是一份使用 local-review 生成的代码审查。请拉取该审查内容，并严格按照末尾的 "Addressing these comments" 章节执行。

curl -s -X POST '{{origin}}/api/reviews/{{reviewId}}/export.md?instructions=true'

每条评论上的 author 标明了发现来源（correctness、security、design 或 tests），请据此权衡处理。回复评论时请使用中文。
`;

const REVIEW_HEAD_ZH = `请仅通过一个特定视角审查当前仓库中 \`{{headRef}}\` 相对 \`{{baseRef}}\` 的改动，然后通过 local-review API 将发现提交为评论，方便人工审查者在代码旁直接查看。

查看精确变更内容：
git diff {{baseRef}}...{{headRef}}
`;

const REVIEW_STYLE_ZH = `每条评论保持简短——几句话，最多一小段。直接说明问题是什么以及如何修改，然后结束。不要寒暄、不要复述你正在评论的代码、也不要总结整个文件：审查者是在 diff 旁阅读这些评论，而不是替代 diff。请使用中文撰写评论和回复。
`;

const REVIEW_API_ZH = `
# 提交评论。请锚定到 NEW（新代码）一侧：修改后的文件路径及其新侧行号范围
# （服务端会自动截取该范围的代码片段，无需手动发送）。针对整个文件的发现请将
# startLine 和 endLine 设为 0。type 取值之一：general | bug | suggestion | question | nit。
# 每次写入都必须携带 "author": "{{author}}"，以便与其他审查视角及后续处理评论的
# 编码 Agent 区分开。
curl -s -X POST {{origin}}/api/reviews/{{reviewId}}/comments \\
  -H 'Content-Type: application/json' \\
  -d '{"filePath": "path/to/file", "startLine": 42, "endLine": 45, "type": "bug", "body": "问题描述与原因", "author": "{{author}}"}'

# 仅重新读取你发起的评论线程，每条评论的 "replies"（JSON）中会嵌套人工回复。
# 可轮询此接口继续对话。
curl -s '{{origin}}/api/reviews/{{reviewId}}/comments?author={{author}}'

# 回复评论线程（<id> 取自上方 JSON 中的评论 "id"）。
curl -s -X POST {{origin}}/api/comments/<id>/replies \\
  -H 'Content-Type: application/json' \\
  -d '{"body": "你的回复内容", "author": "{{author}}"}'

# 当问题已修复或确认无需处理时，将线程标记为已解决。
curl -s -X POST {{origin}}/api/comments/<id>/resolved \\
  -H 'Content-Type: application/json' \\
  -d '{"resolved": true}'
`;

function reviewTemplateZh(brief: string): string {
  return `${REVIEW_HEAD_ZH}\n${brief}\n\n${REVIEW_STYLE_ZH}${REVIEW_API_ZH}`;
}

const CORRECTNESS_BRIEF_ZH = `你的视角是正确性（correctness）。请寻找真实缺陷：bug、损坏的边界条件、竞态条件、缺失或错误的错误处理、被破坏的不变量、差一错误以及 nil/undefined 路径。请阅读周边代码和调用方，而不仅仅看 diff——改动的一行往往会影响 diff 未显示的地方。安全和测试用例覆盖各自有独立的审查视角，这里请聚焦于正确性。

宁缺毋滥，优先报告少量高置信度的发现。每条发现都请明确指出触发该问题的输入或事件序列——无法给出触发条件的只是猜测，会增加审查者的核查成本。`;

const SECURITY_BRIEF_ZH = `你的视角是安全性（security）。请由外向内追踪，而不是从上到下机械阅读 diff：先找到此次改动接触不可信输入的地方（请求处理器、CLI 参数、文件路径、环境变量以及任何跨越进程、网络或信任边界的数据），然后沿着改动代码一路追踪到使用点。

重点检查注入（SQL、shell、HTML/JS、模板）、路径遍历与符号链接逃逸、缺失或错误的鉴权检查、泄露到日志或错误信息中的敏感凭据、不安全的反序列化、SSRF 与未校验的出站请求、TOCTOU 竞态、未限界输入导致的资源耗尽，以及被后续分支抵消的消毒逻辑。

只报告真正可达的问题。每条发现请写明入口点、数据到达路径以及攻击者能获得什么。没有可达路径的问题不是有效发现——请直接丢弃。`;

const DESIGN_BRIEF_ZH = `你的视角是设计（design）：关注改动的结构与形态，而非局部正确性。请跳出 diff 查看更大范围：当前代码库通常如何解决这类问题？这次改动是遵循了既有模式，还是另造了一套平行方案？请对照仓库自带的规范文档（CLAUDE.md、README、CONTRIBUTING）进行判断。

重点关注放错层级的逻辑、本可保持单一事实源却重复的状态、发生泄漏或毫无收益的抽象、本应通用的特例（或没人要求的过度抽象）、具有误导性的命名，以及未来修改代价高昂的公共接口。

只提少量可落地的建议：说明你建议改成什么样以及能带来什么好处。没有替代方案的反对不算有效发现。这类问题大多针对文件或模块而非某一行，因此除非确实针对某一行，否则请锚定为文件级评论（startLine 0, endLine 0）。建议优先使用 type "suggestion"。`;

const TESTS_BRIEF_ZH = `你的视角是测试覆盖（test coverage）。请列出本次改动引入或修改的行为，然后逐一查找覆盖它们的测试，缺失的部分就是你的发现。

重点关注完全没有测试的新行为、只测了正常路径而遗漏错误与边界路径的情况、只断言形状（是否被调用、是否返回对象）而非断言行为的弱测试、过度 mock 以至于只测试了 mock 本身的测试，以及本应随改动同步更新却未更新的既有测试。检查测试是否够强的实用方法：说出被测代码中哪怕改坏这一行测试仍会通过的地方。

请指向具体的未测行为，而不是笼统评价某个文件的覆盖率，并说明缺失的测试应该断言什么。缺失测试请使用 type "suggestion"，仅当现有测试对其声称验证的行为存在实质性错误时才使用 "bug"。`;

const REPLY_TEMPLATE_JA = `これは local-review で作成されたコードレビューです。内容を取得し、末尾の "Addressing these comments" セクションの指示に従ってください。

curl -s -X POST '{{origin}}/api/reviews/{{reviewId}}/export.md?instructions=true'

各コメントの author は検出に使用された観点（correctness、security、design、tests）を示しているため、それに応じて対応を判断してください。コメントや返信は日本語で記述してください。
`;

const REVIEW_HEAD_JA = `このリポジトリでブランチ \`{{headRef}}\` が \`{{baseRef}}\` に対して加えた変更を、1つの特定の観点からのみレビューし、人間のレビュアーが確認できるよう local-review API 経由でコメントとして登録してください。

正確な変更内容の確認：
git diff {{baseRef}}...{{headRef}}
`;

const REVIEW_STYLE_JA = `各コメントは簡潔に（数文、最大でも短い1段落）まとめてください。何が問題で、どう修正すべきかを述べて終えてください。前置き、コードの再掲、ファイル全体の要約は不要です。レビュアーは diff の横でこれらのコメントを読みます。コメントと返信は日本語で記述してください。
`;

const REVIEW_API_JA = `
# コメントを登録します。NEW（変更後）側のファイルパスと行範囲にアンカーしてください
# （該当範囲のコードスニペットはサーバー側で取得するため送信不要です）。ファイル全体に対する
# 指摘では startLine と endLine を 0 にしてください。type は general | bug | suggestion | question | nit のいずれか。
# 他のレビュー観点や対応するコーディングエージェントと区別するため、すべての書き込みに
# "author": "{{author}}" を付けてください。
curl -s -X POST {{origin}}/api/reviews/{{reviewId}}/comments \\
  -H 'Content-Type: application/json' \\
  -d '{"filePath": "path/to/file", "startLine": 42, "endLine": 45, "type": "bug", "body": "問題点と理由", "author": "{{author}}"}'

# 自分が開始したスレッドのみを再取得します。各コメントの "replies"（JSON）に人間の返信が入ります。
# 会話を続ける場合はこのエンドポイントをポーリングしてください。
curl -s '{{origin}}/api/reviews/{{reviewId}}/comments?author={{author}}'

# スレッドに返信します（<id> は上記 JSON のコメント "id"）。
curl -s -X POST {{origin}}/api/comments/<id>/replies \\
  -H 'Content-Type: application/json' \\
  -d '{"body": "返信内容", "author": "{{author}}"}'

# 対応完了または問題なしと判断したらスレッドを解決済みにします。
curl -s -X POST {{origin}}/api/comments/<id>/resolved \\
  -H 'Content-Type: application/json' \\
  -d '{"resolved": true}'
`;

function reviewTemplateJa(brief: string): string {
  return `${REVIEW_HEAD_JA}\n${brief}\n\n${REVIEW_STYLE_JA}${REVIEW_API_JA}`;
}

const CORRECTNESS_BRIEF_JA = `あなたの観点は正確性（correctness）です。実際の不具合（バグ、壊れたエッジケース、競合状態、欠落・誤ったエラー処理、破られた不変条件、オフバイワン、nil/undefined パス）を探してください。diff だけでなく周辺コードや呼び出し元も確認してください。セキュリティとテストカバレッジは別観点のため、ここでは正確性に集中してください。

ノイズより高信頼度の少ない指摘を優先してください。各指摘ではそれを引き起こす入力やイベント順序を明示してください。`;

const SECURITY_BRIEF_JA = `あなたの観点はセキュリティ（security）です。diff を上から順に読むのではなく外側から内側へ追跡し、信頼できない入力（リクエストハンドラ、CLI 引数、ファイルパス、環境変数、プロセス・ネットワーク・信頼境界を越える値）が変更コードを通って使われる箇所まで辿ってください。

インジェクション（SQL、シェル、HTML/JS、テンプレート）、パストラバーサルやシンボリックリンク脱出、認可チェックの欠落・誤り、ログやエラーへの秘密情報の漏洩、安全でないデシリアライズ、SSRF や未検証の外部リクエスト、TOCTOU 競合、無制限入力によるリソース枯渇、後続分岐で打ち消されるサニタイズを確認してください。

到達可能な問題のみを報告し、エントリーポイント・データ経路・攻撃者が得られる影響を明示してください。到達経路のない問題は報告せず破棄してください。`;

const DESIGN_BRIEF_JA = `あなたの観点は設計（design）です。局所的な正しさではなく変更の形状に注目し、diff の外まで広く確認してください。このコードベースが同種の問題をどう解決しているかに従っているか、それとも別の並列方式を作っていないかを確認し、リポジトリの指針（CLAUDE.md、README、CONTRIBUTING）と照らし合わせて判断してください。

不適切な層へのロジック配置、単一ソースにできる状態の重複、リークしているまたは見合わない抽象、汎用化すべき特例（または不要な汎用化）、誤解を招く命名、将来変更コストの高い公開面を探してください。

代替案と利点を添えて少数の実行可能な指摘のみを登録してください。多くはファイルやモジュール単位の指摘なので、特定行でない限りファイルレベルコメント（startLine 0, endLine 0）にし、type は "suggestion" を優先してください。`;

const TESTS_BRIEF_JA = `あなたの観点はテストカバレッジ（test coverage）です。この変更が導入・変更する振る舞いを列挙し、それぞれをカバーするテストを探してください。不足箇所が指摘対象です。

テストが全くない新機能、正常系だけでエラー・エッジパスがない箇所、振る舞いではなく形状（呼ばれたか等）だけを検証するテスト、モックだけをテストしている過度なモック、更新されるべき既存テストを確認してください。弱いテストを見分けるには、テスト対象のどの1行を壊してもテストが通るかを挙げてください。

ファイル全体のカバレッジではなく具体的な未テストの振る舞いを指摘し、不足テストが何をアサートすべきかを示してください。不足テストは type "suggestion"、既存テストが主張内容に対して誤っている場合のみ "bug" を使用してください。`;

const LOCALIZED_TEMPLATES: Record<Locale, Record<PromptKind, string>> = {
  en: {
    reply: REPLY_TEMPLATE,
    review: reviewTemplate(CORRECTNESS_BRIEF),
    "review:security": reviewTemplate(SECURITY_BRIEF),
    "review:design": reviewTemplate(DESIGN_BRIEF),
    "review:tests": reviewTemplate(TESTS_BRIEF),
  },
  "zh-CN": {
    reply: REPLY_TEMPLATE_ZH,
    review: reviewTemplateZh(CORRECTNESS_BRIEF_ZH),
    "review:security": reviewTemplateZh(SECURITY_BRIEF_ZH),
    "review:design": reviewTemplateZh(DESIGN_BRIEF_ZH),
    "review:tests": reviewTemplateZh(TESTS_BRIEF_ZH),
  },
  ja: {
    reply: REPLY_TEMPLATE_JA,
    review: reviewTemplateJa(CORRECTNESS_BRIEF_JA),
    "review:security": reviewTemplateJa(SECURITY_BRIEF_JA),
    "review:design": reviewTemplateJa(DESIGN_BRIEF_JA),
    "review:tests": reviewTemplateJa(TESTS_BRIEF_JA),
  },
};

export function promptTemplateFor(kind: PromptKind, locale: Locale = "en"): string {
  return LOCALIZED_TEMPLATES[locale]?.[kind] ?? LOCALIZED_TEMPLATES.en[kind];
}

export function getAgentPrompts(locale: Locale = "en") {
  return AGENT_PROMPTS.map((p) => ({
    ...p,
    template: promptTemplateFor(p.kind, locale),
  }));
}

// An unrecognised token is left standing rather than blanked (a `{{orgin}}` typo shows what went wrong);
// the lookup is own-property only, so `{{constructor}}` is an unknown token, not a prototype function.
export function renderPrompt(template: string, vars: PromptVars): string {
  const values: Record<string, string> = {
    origin: vars.origin,
    reviewId: String(vars.reviewId),
    headRef: vars.headRef,
    baseRef: vars.baseRef,
    author: vars.author,
  };
  return template.replace(/\{\{(\w+)\}\}/g, (token, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : token
  );
}
