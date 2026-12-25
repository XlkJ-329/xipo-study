export interface UploadLimits {
  max_request_mb: number
  max_pages_per_task: number
  max_images_per_task: number
  recommended_chunk_pages: number
  supported_extensions: string[]
}

export interface PublicSiteConfig {
  site_name: string
  site_subtitle: string
  site_home_url: string
  site_home_label: string
  captcha_enabled: boolean
  invite_required: boolean
  admin_enabled: boolean
  upload_limits: UploadLimits
  version: string
}

export interface Preferences {
  groupSize: number
  autoExpandOnCorrect: boolean
  shuffle: boolean
  shuffleOptions?: boolean
  masterThreshold: number
  api_mode?: 'official' | 'personal'
}

export type QuestionType = 'term' | 'choice' | 'blank' | 'judge' | 'essay'
export type QuizMode = QuestionType | 'mock'
// 学科为自由文本（后端限 50 字符）
export type Subject = string
export type Visibility = 'private' | 'group' | 'shared'
export type QuizScope = 'chapter' | 'all_random'
export type BookVote = 1 | -1 | 0

export interface SourceRef {
  pages: number[]
  excerpt: string
}

export type TaskMode = 'extract' | 'generate'
export type Difficulty = 'basic' | 'standard' | 'hard'
export type AnswerOrigin = 'original' | 'ai_generated'
export type VerifyStatus = 'verified' | 'flagged' | 'unchecked'

export interface LastSelectionEntry {
  book_id: number
  chapter_ids: number[]
}

export interface LastSelections {
  default_book_id: number | null
  by_mode: Partial<Record<QuizMode, LastSelectionEntry>>
}

export interface User {
  id: number
  username: string
  preferences: Preferences
  last_selections: LastSelections
  avatar?: string
  public_id?: string
}

export interface ApiConfig {
  id: number
  provider_id: string
  display_name: string
  base_url: string
  protocol: 'openai' | 'anthropic'
  api_key_masked: string
  has_key: boolean
  models: string[]
  chat_model: string
  vision_model: string
  calls: number
  last_used_at: string | null
  created_at: string | null
}

export interface ApiUsageDay {
  day: string
  calls: number
  prompt_tokens: number
  completion_tokens: number
  tokens: number
  cost: number
}

export interface ApiUsage {
  total_calls: number
  total_tokens: number
  cost: number
  weekly: ApiUsageDay[]
  items: Array<{
    id: number
    provider_id: string
    display_name: string
    calls: number
    tokens: number
    cost: number
    last_used_at: string | null
  }>
}

export interface BookChapter {
  id: number
  title: string
  question_count: number
  counts_by_type?: Partial<Record<QuestionType, number>>
  seen_by_type?: Partial<Record<QuestionType, number>>
  studied_count?: number
  completed?: boolean
  last_studied_at?: string | null
}

export interface CountsByType {
  term: number
  choice: number
  blank: number
  judge: number
  essay: number
  total: number
}

export type BookKind = '真题' | '模拟题' | '练习题'

export interface Book {
  id: number
  title: string
  subject: Subject | string
  description: string
  visibility: Visibility
  kind?: BookKind
  school?: string
  owner_id: number | null
  owner_name: string
  is_mine: boolean
  shared_user_ids?: number[]
  shared_count?: number
  counts_by_type: CountsByType
  seen_by_type?: Partial<Record<QuestionType, number>>
  mastered_count: number
  wrong_count: number
  wrong_by_type?: Partial<Record<QuestionType, number>>
  chapters: BookChapter[]
  likes_count: number
  dislikes_count: number
  approval_rate: number | null
  user_vote: BookVote
}

export interface BookVoteResult {
  book_id: number
  likes_count: number
  dislikes_count: number
  approval_rate: number | null
  user_vote: BookVote
}

export interface YearPaper {
  year_tag: string
  total: number
  breakdown: Record<QuestionType, number>
}

export interface Question {
  id: number
  book_id: number
  chapter_id: number
  type: QuestionType
  question: string
  options: string[]
  answer: string
  analysis: string
  pitfall: string
  year_tag: string
  image_url?: string
  source_ref?: SourceRef | string | null
}

export type RecordStatus = 'unlearned' | 'learning' | 'mastered'

export interface QuizRecord {
  id: number
  user_id: number
  question_id: number
  status: RecordStatus
  wrong_count: number
  consecutive_correct: number
  is_starred: boolean
  last_reviewed_at: string | null
}

export interface SessionItem {
  question: Question
  record: QuizRecord
  note: string
}

export interface SubmitResult {
  record: QuizRecord
  today_count: number
}

export interface BlankVerdict {
  index: number
  student: string
  expected: string
  correct: boolean
  note: string
}

export interface GradeResult {
  score: number
  is_pass: boolean
  matched_points: string[]
  missed_points: string[]
  feedback: string
  blanks?: BlankVerdict[]
}

export interface DailyStat {
  date: string
  count: number
  answered: number
  correct: number
  accuracy: number | null
}

export interface Overview {
  today_count: number
  total_mastered: number
  total_wrong: number
  streak_days: number
  calendar_days: string[]
  daily?: DailyStat[]
}

export interface NoteResult {
  question_id: number
  content: string
  updated_at: string
}

export interface UploadItem {
  type: QuestionType
  question: string
  options: string[]
  answer: string
  analysis: string
  pitfall: string
  year_tag: string
  source_ref?: SourceRef | null
  answer_origin?: AnswerOrigin
  verify_status?: VerifyStatus
  verify_note?: string
}

export type UploadStatus =
  | 'queued'
  | 'extracting'
  | 'processing'
  | 'review_ready'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type UploadStage =
  | 'queued'
  | 'extracting'
  | 'transcribing'
  | 'slicing'
  | 'generating'
  | 'enriching'
  | 'verifying'
  | 'review_ready'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface FailedUnit {
  unit: string
  stage: string
  reason: string
}

export interface QaIssue {
  severity: 'error' | 'warn'
  index: number
  code: string
  type: string
  message: string
  stem: string
}

export interface QaReport {
  ok: boolean
  error_count: number
  warning_count: number
  verified_count?: number
  flagged_count?: number
  issues: QaIssue[]
  stats: {
    total: number
    by_type: Partial<Record<QuestionType, number>>
    empty_answer: number
    empty_analysis: number
  }
}

export interface TokenUsage {
  prompt_tokens: number
  completion_tokens: number
  estimated_cost_cny: number
}

export interface DocTocItem {
  title: string
  start_page: number
  end_page: number
}

export interface InspectFileInfo {
  filename: string
  kind: string
  size_bytes: number
  total_pages: number
  sampled_text_ratio: number
  is_scanned_likely: boolean
  toc: DocTocItem[]
}

export interface UploadInspectResult {
  files: InspectFileInfo[]
  total_units: number
  max_pages_per_task: number
  exceeds_single_task_limit: boolean
  suggested_ranges: string[]
  warnings: string[]
}

export interface UploadTask {
  id?: string
  task_id: string
  book_id?: number
  book_title?: string
  chapter_id?: number
  chapter_title?: string
  task_mode?: TaskMode
  page_range?: string
  status: UploadStatus
  stage?: UploadStage
  total_images: number
  processed_images: number
  chunk_total?: number
  chunk_done?: number
  progress_pct?: number
  estimated_total_seconds: number
  remaining_seconds: number
  eta_seconds?: number
  failed_units?: FailedUnit[]
  warnings?: string[]
  items_count?: number
  flagged_count?: number
  qa_report?: QaReport | null
  token_usage?: TokenUsage | null
  parsed_items: UploadItem[]
  error_message: string | null
  created_at?: string
}

export interface UploadCreateResult {
  id?: string
  task_id: string
  book_id: number
  total_images: number
  estimated_total_seconds: number
  status: UploadStatus
  stage?: UploadStage
}

export interface BatchResult {
  inserted_count: number
  skipped_count: number
  book_id: number
  qa?: QaReport
}

export interface BookDraft {
  title: string
  subject: Subject
  description: string
  visibility: Visibility
}

export interface PracticeSession {
  id: number
  user_id: number
  book_id: number
  mode: QuizMode
  scope_label: string
  total_count: number
  correct_count: number
  accuracy: number
  duration_seconds: number
  created_at: string
}

export interface SessionCompletePayload {
  book_id: number
  mode: QuizMode
  scope_label: string
  total_count: number
  correct_count: number
  accuracy: number
  duration_seconds: number
}

export interface SessionAggregate {
  key: string
  sessions: number
  total_count: number
  correct_count: number
  accuracy: number
  duration_seconds: number
}

export interface SessionHistory {
  items: PracticeSession[]
  by_mode: SessionAggregate[]
  by_scope: SessionAggregate[]
}

export interface QuizConfig {
  mode: QuizMode
  bookId: number
  bookTitle: string
  chapterIds: number[]
  wrongOnly: boolean
  shuffle: boolean
  /** 以练习方式打开（错题复习），即使底层抽题模式是 mock 也不进入考场模式。 */
  practice?: boolean
  limit?: number
  scope?: QuizScope
  yearTag?: string
  exitTo?: 'home' | 'stats'
}

export const MODE_META: Record<QuizMode, { label: string; short: string; hint: string }> = {
  term: { label: '名词解释', short: '名解', hint: '核心定义与关键词' },
  choice: { label: '选择题', short: '选择', hint: '单题选择作答' },
  blank: { label: '填空题', short: '填空', hint: '多空逐空填写' },
  judge: { label: '判断题', short: '判断', hint: '正确 √ / 错误 ×' },
  essay: { label: '简答题及分析题', short: '简答', hint: '采分点与逻辑链' },
  mock: { label: '全套模拟', short: '模拟', hint: '多题型综合组卷模拟' },
}

export const QUESTION_TYPES: QuestionType[] = ['term', 'choice', 'blank', 'judge', 'essay']

export interface UploadRules {
  rules: {
    transcribe: string
    slice_rule: string
    enrich: string
  }
  blacklist: string[]
  defaults: {
    transcribe: string
    slice_rule: string
    enrich: string
    blacklist: string[]
  }
  customized: boolean
}

export interface UploadRecord {
  task_id: string
  status: UploadStatus
  stage?: UploadStage
  task_mode?: TaskMode
  book_id: number
  book_title: string
  subject: string
  total: number
  flagged_count?: number
  counts: Record<string, number>
  created_at: string
}

export type FriendRelation = 'self' | 'friend' | 'incoming' | 'outgoing' | 'none'

export interface FriendUser {
  id: number
  username: string
  public_id: string
  avatar: string
  alias?: string
}

export interface FriendRequest {
  id: number
  user: FriendUser
  created_at: string
  status: 'pending' | 'accepted' | 'rejected'
  responded_at?: string | null
}

export interface FriendsPayload {
  friends: FriendUser[]
  incoming: FriendRequest[]
  outgoing: FriendRequest[]
  friend_count: number
}

export interface FriendSearchResult {
  user: FriendUser
  relation: FriendRelation
  request_id: number | null
}

// ===== Admin Panel Types =====
export interface AdminOverview {
  admin: string
  counts: {
    users: number
    books: number
    chapters: number
    questions: number
    upload_tasks: number
    records: number
    notes: number
    study_logs: number
  }
}

export interface AdminUserItem {
  id: number
  username: string
  disabled?: boolean
  created_at: string
  book_count: number
  record_count: number
  wrong_count: number
  study_days: number
}

export interface AdminBookItem {
  id: number
  title: string
  subject: string
  school?: string
  kind?: BookKind
  description?: string
  visibility: Visibility
  owner_id: number | null
  owner_name: string
  chapter_count: number
  counts_by_type: CountsByType
  created_at: string
}

export interface AdminTaskItem {
  id: string
  task_id?: string
  user_id?: number
  username?: string
  book_id?: number
  book_title?: string
  status: UploadStatus
  stage?: UploadStage
  task_mode?: TaskMode
  total_images: number
  processed_images: number
  error_message?: string | null
  created_at: string
}

export interface AdminSettings {
  invite_required: boolean
  captcha_enabled?: boolean
  max_pages_per_task?: number
}

export type ProviderRole = 'primary' | 'fallback' | 'disabled'

export interface AdminLlmProvider {
  id: number
  name: string
  protocol: 'openai' | 'anthropic'
  base_url: string
  api_key_masked: string
  has_key: boolean
  models: string[]
  chat_model: string
  vision_model: string
  verify_model?: string
  role: ProviderRole
  priority: number
  status?: 'active' | 'error' | 'unconfigured' | 'disabled'
  last_error?: string
  updated_at?: string
}

export interface AdminProviderProbeResult {
  ok: boolean
  latency_ms?: number
  models: string[]
  error?: string
}

export interface AdminInviteItem {
  id: number
  code: string
  note?: string
  max_uses: number
  used_count: number
  expires_at?: string | null
  revoked?: boolean
  status?: string
  created_at: string
}
