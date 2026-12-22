/**
 * 岗位字段定义（单一来源）：
 *   - Structurer 提示词里的 JSON schema
 *   - 岗位详情页的分组展示 / 编辑
 *   - CSV 导出表头
 *   - 完整度评分
 * 都从这里生成。新增字段时同步改 supabase/migrations 里的 jobs 表。
 */

export type JobFieldKind = 'string' | 'text' | 'number' | 'boolean' | 'date' | 'enum' | 'string[]' | 'url';

import { regionName } from '@/lib/region-codes';
import { toList } from '@/lib/list-field';
import { QIANLI_FUNCTION_NAMES, QIANLI_SPECIALTY_L1_NAMES, QIANLI_SPECIALTY_L2_NAMES } from '@/lib/qianli-tags';

export interface JobFieldDef {
  key: string;
  label: string;
  kind: JobFieldKind;
  group: 'basic' | 'location' | 'salary' | 'requirement' | 'content' | 'timeline' | 'link';
  /** 写给大模型的提取说明 */
  hint: string;
  options?: Record<string, string>;
  /** 计入完整度评分的核心字段 */
  core?: boolean;
  /** 系统按规则推出来的字段：不让大模型填（不进提示词），sanitizeJob 里算 */
  derived?: boolean;
  /** 地区字段：库里存选项集编码（数据部门 10-19 #14），显示时转中文名；提取时模型照样给中文名，入库前 applyJobDefaults 转成编码 */
  region?: 'country' | 'province' | 'city';
}

export const JOB_TYPE_LABELS: Record<string, string> = {
  graduate: '校招 / 应届', intern: '实习', program: '管培 / 专项计划', full_time: '社招全职', part_time: '兼职', contract: '合同 / 外包',
};

/** 校招口径的岗位类型（默认只采这些） */
export const CAMPUS_JOB_TYPES = ['graduate', 'intern', 'program'];

export const RECRUIT_SEASON_LABELS: Record<string, string> = {
  autumn: '秋招', spring: '春招', summer_intern: '暑期实习', winter_intern: '寒假实习', daily_intern: '日常实习', rolling: '常年招聘',
};

export const SENIORITY_LABELS: Record<string, string> = {
  intern: '实习生', entry: '初级 / 应届', mid: '中级', senior: '高级', lead: '专家 / 技术负责人',
  manager: '经理', director: '总监', executive: '高管',
};

/**
 * 岗位来源（jobs.source，数据部门字段表「内容来源(source)」）：按岗位从哪个招聘渠道抓到的归类。
 * 数据部门 10-13 要在岗位库上按来源筛选；值由 jobSourceOf(详情链接 / 来源页) 推出，入库时写、存量由 scripts/fix-1013.mts 回填。
 */
export const JOB_SOURCE_LABELS: Record<string, string> = {
  official: '企业官网', beisen: '北森', hotjob: 'Hotjob', moka: 'Moka', feishu: '飞书招聘', dayee: '大易',
  workday: 'Workday', greenhouse: 'Greenhouse', lever: 'Lever', other_ats: '其他招聘系统', third_party: '第三方招聘站',
  qianli_task: '潜历实战任务',   // 潜历任务带来的岗位（迁移 080）
};
const SOURCE_HOSTS: [string, RegExp][] = [
  ['beisen', /(^|\.)(zhiye\.com|beisen\.com|italent\.cn)$/], ['hotjob', /(^|\.)hotjob\.cn$/], ['moka', /(^|\.)mokahr\.com$/],
  ['feishu', /(^|\.)(feishu\.cn|larksuite\.com|jobs\.bytedance\.com)$/], ['dayee', /(^|\.)dayee\.com$/],
  ['workday', /(^|\.)myworkdayjobs\.com$/], ['greenhouse', /(^|\.)greenhouse\.io$/], ['lever', /(^|\.)lever\.co$/],
  ['other_ats', /(^|\.)(ashbyhq\.com|smartrecruiters\.com|icims\.com|jobvite\.com|successfactors\.(com|eu)|taleo\.net|oraclecloud\.com|workable\.com|bamboohr\.com|recruitee\.com|teamtailor\.com|eightfold\.ai|phenompeople\.com|avature\.net|brassring\.com)$/],
  ['third_party', /(^|\.)(yingjiesheng\.com|gaoxiaojob\.com|nowcoder\.com|zhaopin\.com|51job\.com|liepin\.com|zhipin\.com|shixiseng\.com|linkedin\.com|indeed\.com|glassdoor\.com|lagou\.com|dajie\.com|iguopin\.com|ncss\.cn|gov\.cn|edu\.cn|mp\.weixin\.qq\.com)$/],
];
export function jobSourceOf(...urls: (string | null | undefined)[]): string | null {
  for (const u of urls) {
    if (!u) continue;
    let host = '';
    try { host = new URL(u).hostname.toLowerCase(); } catch { continue; }
    return SOURCE_HOSTS.find(([, re]) => re.test(host))?.[0] || 'official';
  }
  return null;
}

export const REMOTE_TYPE_LABELS: Record<string, string> = { onsite: '现场办公', hybrid: '混合办公', remote: '远程' };

export const EDUCATION_LABELS: Record<string, string> = {
  none: '不限', associate: '大专', bachelor: '本科', master: '硕士', phd: '博士',
};

export const SALARY_PERIOD_LABELS: Record<string, string> = { per_hour: '元/小时', per_day: '元/天', per_week: '元/周', per_month: '元/月', per_year: '元/年', per_project: '元/项目' };

/** 对方的岗位类型枚举（jobs.kind）；job_type 是我们更细的校招口径，两者并存 */
export const KIND_LABELS: Record<string, string> = {
  campus_fulltime: '校招全职', company_internship: '公司实习', social_position: '社招', research_internship: '科研实习', phd_open_position: 'PhD 直招',
  summer_school: '暑期学校', camp: '高校营', competition: '竞赛', lecture: '讲座', conference: '学术会议', volunteer: '公益项目',
};
/** 企业找到的岗位 / 项目只用这三个（数据部门 11-05 #81，周赞灵）；其他 key 是项目库那边的，这里只留着显示老数据 */
export const COMPANY_JOB_KINDS = ['campus_fulltime', 'company_internship', 'social_position'] as const;
export const COMPANY_JOB_KIND_LABELS: Record<string, string> = Object.fromEntries(COMPANY_JOB_KINDS.map(k => [k, KIND_LABELS[k]]));
/** 不在三个里的归过去：PhD 直招 → 校招全职（#81），科研实习 → 公司实习；其他按 job_type 推，推不出留空 */
export function companyJobKind(kind: unknown, jobType?: unknown): string | null {
  const k = String(kind || '');
  if ((COMPANY_JOB_KINDS as readonly string[]).includes(k)) return k;
  if (k === 'phd_open_position') return 'campus_fulltime';
  if (k === 'research_internship') return 'company_internship';
  return KIND_BY_JOB_TYPE[String(jobType || '')] || null;
}
export const KIND_BY_JOB_TYPE: Record<string, string> = { graduate: 'campus_fulltime', program: 'campus_fulltime', intern: 'company_internship', part_time: 'company_internship', full_time: 'social_position', contract: 'social_position' };
export const ACCEPT_FOREIGN_LABELS: Record<string, string> = { accepted: '接受', not_accepted: '不接受' };
export const FORM_OF_PLAY_LABELS: Record<string, string> = { online: '线上', offline: '线下', online_and_offline: '线上和线下' };
export const GRADE_LABELS: Record<string, string> = {
  college_freshman: '大一', college_sophomore: '大二', college_junior: '大三', college_senior: '大四', college_student: '大学生', master_student: '硕士生', phd_student: '博士生',
  high_school_student: '高中生', high_school_freshman: '高一', high_school_sophomore: '高二', high_school_senior: '高三', middle_school_stu: '初中生', primary_school_stu: '小学生',
};

export const JOB_STATUS: Record<string, { label: string; color: string }> = {
  open: { label: '在招', color: 'success' },
  closed: { label: '已下线', color: 'default' },
  unknown: { label: '未知', color: 'warning' },
};

export const JOB_GROUPS: Record<JobFieldDef['group'], string> = {
  basic: '基本信息', location: '工作地点', salary: '薪酬', requirement: '任职要求',
  content: '岗位内容', timeline: '时间与状态', link: '链接',
};

export const JOB_FIELDS: JobFieldDef[] = [
  { key: 'name', label: '岗位名称', kind: 'string', group: 'basic', core: true, hint: '岗位名称，保持官网原文（不要翻译）。' },
  { key: 'title_cn', label: '岗位名称（中文）', kind: 'string', group: 'basic', hint: '岗位名称的中文翻译；原文已是中文则与 title 相同。' },
  { key: 'job_req_id', label: '岗位编号', kind: 'string', group: 'basic', hint: '企业内部岗位编号 / Requisition ID / Job ID，页面上没有则为 null。' },
  { key: 'department', label: '部门 / 团队', kind: 'string', group: 'basic', hint: '所属部门、团队或业务线，保持原文。' },
  { key: 'job_function', label: '职能类别', kind: 'string', group: 'basic', core: true, hint: '职能类别，用中文归类，取其一：研发 / 算法与数据 / 产品 / 设计 / 运营 / 市场 / 销售 / 客户服务 / 咨询 / 金融与投资 / 财务 / 法务与合规 / 人力资源 / 行政 / 供应链与采购 / 生产制造 / 硬件与工程 / 医疗与生命科学 / 教育 / 管理 / 其他。' },
  { key: 'kind', label: '类型', kind: 'enum', group: 'basic', options: COMPANY_JOB_KIND_LABELS, hint: '类型，只能三选一：校招全职 campus_fulltime（含应届、管培、博士 / PhD 招聘）/ 公司实习 company_internship（含科研实习）/ 社招 social_position。' },
  { key: 'job_type', label: '岗位类型', kind: 'enum', group: 'basic', core: true, options: JOB_TYPE_LABELS, hint: '岗位类型。校园招聘 / 应届生 / new grad 填 graduate；实习填 intern；管培生 / 轮岗 / 专项人才计划（整个项目而非单个岗位）填 program；要求工作经验的社会招聘填 full_time。' },
  { key: 'program_name', label: '所属校招项目', kind: 'string', group: 'basic', core: true, hint: '所属校招 / 实习项目的官方名称（如 "2027 届秋季校园招聘"、"STEP Internship"、"未来之星管培生计划"），保持原文。' },
  { key: 'recruit_season', label: '招聘季', kind: 'enum', group: 'basic', options: RECRUIT_SEASON_LABELS, hint: '招聘季：秋招 autumn / 春招 spring / 暑期实习 summer_intern / 寒假实习 winter_intern / 日常实习 daily_intern / 常年 rolling。' },
  { key: 'seniority', label: '职级', kind: 'enum', group: 'basic', options: SENIORITY_LABELS, hint: '职级，根据名称与经验要求判断。' },
  { key: 'number_of_recruits', label: '招聘人数', kind: 'string', group: 'basic', hint: '招聘人数，页面明确写了才填（数字或「若干」）。' },
  { key: 'organizer', label: '主办方', kind: 'string', group: 'basic', hint: '主办方 / 招聘主体：这个岗位是哪家公司招的就填哪家（子公司、联合招聘的机构照实填）；没写时入库默认填所属企业名（数据部门 10-14）。' },
  { key: 'if_develop_management', label: '管培项目', kind: 'boolean', group: 'basic', derived: true, hint: '岗位名里有「管培」为是，否则为否（数据部门 2026-10-10 口径）。' },
  // 潜历标签：库里存 value、页面显示中文名；入库后由 qianli-labels.ts 按数据部门的提示词专门打（10-20 #15 #17）
  { key: 'qianli_job_labels', label: '潜历职能标签', kind: 'string[]', group: 'basic', derived: true, options: QIANLI_FUNCTION_NAMES, hint: '26 个职能标签选一个，存 value（如 mgmt_trainee = SWE）。' },
  // 陈彩瑛 10-23 #26：留空 / 凭岗位名判断的原因要在页面和导出里看得到，方便人工照原因改标签
  { key: 'qianli_job_labels_reason', label: '职能标签说明', kind: 'string', group: 'basic', derived: true, hint: '职能标签怎么来的：仅凭岗位名称判断 / 没有 JD，岗位名也看不出职能 / 26 个职能都对不上：… / 匹配度低：…；正常判定的写判断依据。' },
  { key: 'qianli_job_specialty_labels', label: '潜历特色标签', kind: 'string[]', group: 'basic', derived: true, options: QIANLI_SPECIALTY_L1_NAMES, hint: '一级特色标签 value 数组（由二级反推）。' },
  { key: 'qianli_specialty_labels_reason', label: '潜历特色标签（二级）', kind: 'string[]', group: 'basic', derived: true, options: QIANLI_SPECIALTY_L2_NAMES, hint: '二级特色标签 value 数组。' },

  { key: 'location', label: '工作地点', kind: 'string', group: 'location', core: true, hint: '工作地点原文；多个地点用英文分号 ; 分隔。' },
  { key: 'country', label: '国家 / 地区', kind: 'string', group: 'location', region: 'country', hint: '主要工作地点所在国家或地区，用中文（如 美国 / 中国 / 中国香港 / 新加坡）。' },
  { key: 'province', label: '省份', kind: 'string[]', group: 'location', region: 'province', hint: '中国境内的岗位写省份中文全称（如 浙江省 / 北京市）；海外岗位留空数组。' },
  { key: 'city', label: '城市', kind: 'string', group: 'location', region: 'city', hint: '主要工作城市，中国城市写地级市中文全称（如 杭州市 / 苏州市）；海外城市英文地名保持英文。' },
  { key: 'address', label: '工作地址', kind: 'string', group: 'location', hint: '具体办公 / 活动地址（到街道或园区）；没写时入库默认和工作地点一样（数据部门 10-14）。' },
  { key: 'form_of_play', label: '开展形式', kind: 'enum', group: 'location', options: FORM_OF_PLAY_LABELS, hint: '开展形式：线上 online / 线下 offline / 线上和线下 online_and_offline。' },
  { key: 'is_in_campus', label: '是否校内', kind: 'boolean', group: 'location', hint: '是否在校园内进行（校内宣讲 / 校园实验室岗位为 true），普通企业岗位为 false。' },
  { key: 'remote_type', label: '办公方式', kind: 'enum', group: 'location', core: true, options: REMOTE_TYPE_LABELS, hint: '办公方式：现场 onsite / 混合 hybrid / 远程 remote（远程实习、线上实习填 remote）。页面未说明则为 null。' },

  { key: 'internship_salary_min', label: '薪资下限', kind: 'number', group: 'salary', hint: '薪资区间下限，纯数字（以 salary_currency 为单位、salary_unit 为单位）。' },
  { key: 'internship_salary_max', label: '薪资上限', kind: 'number', group: 'salary', hint: '薪资区间上限，纯数字。只有单一数值时 min = max。' },
  { key: 'salary_currency', label: '币种', kind: 'string', group: 'salary', hint: 'ISO 币种代码，如 USD / CNY / HKD / GBP / EUR / SGD。' },
  { key: 'salary_unit', label: '薪资单位', kind: 'enum', group: 'salary', options: SALARY_PERIOD_LABELS, hint: '薪资数字对应的单位：per_hour / per_day / per_week / per_month / per_year / per_project。' },
  { key: 'salary_description', label: '薪酬说明', kind: 'text', group: 'salary', hint: '薪酬原文说明（含奖金、股票、14 薪等），页面没有薪酬信息则为 null。' },

  { key: 'education_requirement', label: '最低学历', kind: 'enum', group: 'requirement', core: true, options: EDUCATION_LABELS, hint: '最低学历要求。' },
  { key: 'education_description', label: '学历说明', kind: 'text', group: 'requirement', hint: '学历要求原文（如 "BS/MS in Computer Science or equivalent practical experience"）。' },
  { key: 'major_requirement', label: '专业要求', kind: 'string', group: 'requirement', hint: '专业 / 学科背景要求，用中文概括，专有名词保留原文。' },
  { key: 'exp_years', label: '经验年限', kind: 'string', group: 'requirement', hint: '工作经验年限，只能写成这几种格式之一：X年、X年以上、X年以下、X-Y年、X-Y年以上、X-Y年以下；按月写的把「年」换成「个月」（X个月以上、X-Y个月）；X、Y 可以是小数（3.5年、4-7年）。原文写明不限就填「不限」；没写年限、应届为 null，不要写 0（数据部门 10-23 #32、11-09）。' },
  { key: 'exp_labels', label: '经验标签（要求）', kind: 'string', group: 'requirement', derived: true, hint: '「任职要求」里的经验标签（如 实习经验；项目经验；竞赛获奖），标签之间用中文分号「；」分隔。' },
  { key: 'exp_labels_jd', label: '经验标签（职责）', kind: 'string', group: 'requirement', derived: true, hint: '「岗位职责」里的经验标签，标签之间用中文分号「；」分隔。' },
  { key: 'skill_labels', label: '技能标签（要求）', kind: 'string', group: 'requirement', derived: true, hint: '「任职要求」里的技能标签（如 Python；SQL；CFA），标签之间用中文分号「；」分隔。' },
  { key: 'skill_labels_jd', label: '技能标签（职责）', kind: 'string', group: 'requirement', derived: true, hint: '「岗位职责」里的技能标签，标签之间用中文分号「；」分隔。' },
  { key: 'skiil_certification', label: '专业技能证书', kind: 'string', group: 'requirement', hint: '要求或优先的专业证书（如 CPA、CFA、PMP），没有则为 null。' },
  { key: 'gpa_min_requirement', label: '最低 GPA', kind: 'number', group: 'requirement', hint: '最低 GPA 要求（数字，如 3.0），未说明为 null。' },
  { key: 'grade', label: '年级要求', kind: 'string[]', group: 'requirement', options: GRADE_LABELS, hint: '面向的年级，只能从这些里选（可多选）：college_freshman 大一 / college_sophomore 大二 / college_junior 大三 / college_senior 大四 / college_student 大学生 / master_student 硕士生 / phd_student 博士生。' },
  { key: 'grad_window_start', label: '要求毕业开始时间', kind: 'date', group: 'requirement', hint: '要求的毕业时间窗口开始 YYYY-MM-DD（如「2026 年 9 月至 2027 年 8 月毕业」→ 2026-09-01）。' },
  { key: 'grad_window_end', label: '要求毕业结束时间', kind: 'date', group: 'requirement', hint: '要求的毕业时间窗口结束 YYYY-MM-DD。' },
  { key: 'language_requirement', label: '语言要求', kind: 'string', group: 'requirement', hint: '语言要求（如 英语流利、普通话母语、日语 N1）。' },
  { key: 'visa_sponsorship', label: '提供签证担保', kind: 'boolean', group: 'requirement', hint: '是否为外籍 / 国际候选人提供工作签证担保（visa sponsorship）。页面明确写提供为 true，明确写不提供或要求已有工作许可为 false，未提及为 null。' },
  { key: 'accept_foreign', label: '是否接受外籍', kind: 'enum', group: 'requirement', options: ACCEPT_FOREIGN_LABELS, hint: '是否接受外籍候选人：明确接受 accepted / 明确要求本国国籍或已有工作许可 not_accepted / 未提及 null。' },
  { key: 'visa_description', label: '签证 / 工作许可说明', kind: 'text', group: 'requirement', hint: '签证担保、工作许可、国籍 / 安全审查要求的原文说明。' },
  { key: 'target_students', label: '面向人群', kind: 'string', group: 'requirement', hint: '面向人群，用中文概括（如 "本科及以上在校生，计算机相关专业"、"2027 届硕博毕业生"）。' },
  { key: 'accepts_overseas_students', label: '面向海外留学生', kind: 'boolean', group: 'requirement', core: true, hint: '是否明确欢迎海外院校留学生 / 海归申请（如写明 "海内外院校毕业生"、"留学生专场"、"海外毕业时间范围"）。明确面向为 true，明确仅限境内院校为 false，未提及为 null。' },
  { key: 'overseas_description', label: '留学生相关说明', kind: 'text', group: 'requirement', hint: '与留学生相关的原文说明：海外毕业时间认定、留学生网申通道 / 专场、海外远程笔面试安排、学历认证要求等。' },
  { key: 'graduation_year', label: '面向届别', kind: 'string', group: 'requirement', core: true, hint: '校招 / 实习面向的毕业届别或毕业时间范围（如 "2027 届" 或 "2026-12 至 2027-08 毕业"）。' },

  { key: 'contact_name', label: '联系人', kind: 'string', group: 'link', hint: '招聘联系人姓名，没有则为 null。' },
  { key: 'contact_email', label: '联系邮箱', kind: 'string', group: 'link', hint: '简历投递邮箱 / 咨询邮箱；页面写了「简历发送至 xx@xx.com」这类投递邮箱一定填在这里。没有则为 null。' },
  { key: 'contact_phone', label: '联系电话', kind: 'string', group: 'link', hint: '联系电话，没有则为 null。' },
  { key: 'contact_wechat', label: '联系微信', kind: 'string', group: 'link', hint: '联系微信 / 公众号，没有则为 null。' },
  { key: 'summary_cn', label: '岗位摘要（中文）', kind: 'text', group: 'content', core: true, hint: '用 2-4 句中文概括这个岗位做什么、要什么样的人。' },
  { key: 'responsibilities', label: '岗位职责', kind: 'text', group: 'content', core: true, hint: '岗位职责，逐字照抄原文（不要概括、不要改写、不要删减），条目之间用换行分隔；原文分「岗位职责一 / 岗位职责二」等多段的全部保留。' },
  { key: 'overview', label: '任职资格', kind: 'text', group: 'content', core: true, hint: '基本任职资格（required / minimum qualifications），逐字照抄原文（不要概括、不要删减），换行分隔；原文分「任职要求一 / 任职要求二」等多段的全部保留。' },
  { key: 'preferred_qualifications', label: '加分项', kind: 'text', group: 'content', hint: '优先 / 加分条件（preferred / nice to have），换行分隔。' },
  { key: 'welfare', label: '福利待遇', kind: 'text', group: 'content', hint: '福利待遇，用中文概括。' },
  { key: 'intern_duration', label: '实习时长 / 到岗要求', kind: 'string', group: 'content', hint: '实习时长与到岗要求（如 "至少 3 个月，每周 4 天"）。非实习为 null。' },
  { key: 'minimum_working_days', label: '每周最低实习天数', kind: 'number', group: 'content', hint: '每周最低到岗天数（数字），非实习或未说明为 null。' },
  { key: 'intern_conversion', label: '实习可转正', kind: 'boolean', group: 'content', hint: '实习是否有转正 / return offer 机会。明确有为 true，明确无为 false，未提及为 null。' },
  { key: 'recruit_process', label: '招聘流程', kind: 'text', group: 'content', hint: '招聘流程，用 → 连接（如 "网申 → 在线测评 → 笔试 → 2 轮面试 → offer"），带上页面给出的各环节时间。' },

  { key: 'official_publish_date', label: '发布日期', kind: 'date', group: 'timeline', hint: '发布日期 YYYY-MM-DD；页面只写 "3 days ago" 这类相对时间则为 null。' },
  { key: 'application_start_date_str', label: '网申开始', kind: 'date', group: 'timeline', hint: '网申 / 投递开始日期 YYYY-MM-DD；未说明为 null。' },
  { key: 'application_end_date_str', label: '网申截止', kind: 'date', group: 'timeline', core: true, hint: '网申 / 投递截止日期 YYYY-MM-DD；滚动招聘或未说明为 null。页面没写年份时按今天的日期推断最近的一个未来日期。' },
  { key: 'application_end_date_time_description', label: '截止时间说明', kind: 'string', group: 'timeline', hint: '截止时间的原文说明（如「北京时间 10 月 31 日 24:00」「滚动招聘，招满即止」）。' },

  { key: 'link', label: '岗位详情页', kind: 'url', group: 'link', core: true, hint: '这个岗位自己的详情页完整 URL（从 Markdown 链接里取）；找不到独立链接则为 null，不要编造。' },
  { key: 'application_rule', label: '投递规则', kind: 'string', group: 'link', hint: '投递规则：投递次数限制（如「仅限投递一个岗位」「最多 2 个志愿」）+ 投递渠道（如「只需投递到 xx@xx.com」「仅接受官网网申」），用一句中文写清；页面没说则为 null。' },
  { key: 'application_website', label: '投递入口', kind: 'url', group: 'link', hint: '投递 / Apply 按钮指向的完整 URL，没有则为 null。' },
  // ── 数据部门 10-14：来源 = 所属企业的名单批次；招聘渠道（原来的「来源」）单独一列；中英文字段由 scripts/fix-1014.mts --only job-lang 翻译回填（不进提取提示词） ──
  { key: 'source', label: '来源', kind: 'string', group: 'link', derived: true, hint: '所属企业在数据部门名单里的批次：潜历一批 / 潜历二批 / ted / 其他（和企业的来源一致）。' },
  { key: 'recruit_channel', label: '招聘渠道', kind: 'enum', group: 'link', derived: true, options: JOB_SOURCE_LABELS, hint: '按岗位链接 / 来源页域名推出的招聘渠道。' },
  { key: 'qianli_task_ids', label: '潜历实战任务 ID', kind: 'string', group: 'link', derived: true, hint: '这个岗位对应的潜历实战任务（任务 flora_external_id，多个用 | 隔开）。任务进来时自动追加，不改岗位内容；在「潜历实战任务」页处理（迁移 080）。' },
  { key: 'name_lang_cn', label: '名称 (Cn)', kind: 'text', group: 'content', derived: true, hint: '名称（中文）。' },
  { key: 'name_lang_en', label: '名称 (En)', kind: 'text', group: 'content', derived: true, hint: '名称（英文）。' },
  { key: 'description_lang_cn', label: '介绍 (Cn)', kind: 'text', group: 'content', derived: true, hint: '介绍（中文）。' },
  { key: 'description_lang_en', label: '介绍 (En)', kind: 'text', group: 'content', derived: true, hint: '介绍（英文）。' },
  { key: 'schedule_lang_cn', label: '流程/日程安排 (Cn)', kind: 'text', group: 'content', derived: true, hint: '流程/日程安排（中文）。' },
  { key: 'schedule_lang_en', label: '流程/日程安排 (En)', kind: 'text', group: 'content', derived: true, hint: '流程/日程安排（英文）。' },
  { key: 'overview_lang_cn', label: '要求描述 (Cn)', kind: 'text', group: 'content', derived: true, hint: '要求描述（中文）。' },
  { key: 'overview_lang_en', label: '要求描述 (En)', kind: 'text', group: 'content', derived: true, hint: '要求描述（英文）。' },
  { key: 'process_lang_cn', label: '报名方式/流程描述 (Cn)', kind: 'text', group: 'content', derived: true, hint: '报名方式/流程描述（中文）。' },
  { key: 'process_lang_en', label: '报名方式/流程描述 (En)', kind: 'text', group: 'content', derived: true, hint: '报名方式/流程描述（英文）。' },
  { key: 'costs_lang_cn', label: '费用描述 (Cn)', kind: 'text', group: 'content', derived: true, hint: '费用描述（中文）。' },
  { key: 'costs_lang_en', label: '费用描述 (En)', kind: 'text', group: 'content', derived: true, hint: '费用描述（英文）。' },
  { key: 'organizer_lang_cn', label: '主办方 (Cn)', kind: 'text', group: 'content', derived: true, hint: '主办方（中文）。' },
  { key: 'organizer_lang_en', label: '主办方 (En)', kind: 'text', group: 'content', derived: true, hint: '主办方（英文）。' },
  { key: 'responsibilities_lang_cn', label: '岗位职责描述 (Cn)', kind: 'text', group: 'content', derived: true, hint: '岗位职责描述（中文）。' },
  { key: 'responsibilities_lang_en', label: '岗位职责描述 (En)', kind: 'text', group: 'content', derived: true, hint: '岗位职责描述（英文）。' },
  { key: 'welfare_lang_cn', label: '福利待遇/奖励描述/项目资助情况 (Cn)', kind: 'text', group: 'content', derived: true, hint: '福利待遇/奖励描述/项目资助情况（中文）。' },
  { key: 'welfare_lang_en', label: '福利待遇/奖励描述/项目资助情况 (En)', kind: 'text', group: 'content', derived: true, hint: '福利待遇/奖励描述/项目资助情况（英文）。' },
  { key: 'address_lang_cn', label: '活动地址 (Cn)', kind: 'text', group: 'content', derived: true, hint: '活动地址（中文）。' },
  { key: 'address_lang_en', label: '活动地址 (En)', kind: 'text', group: 'content', derived: true, hint: '活动地址（英文）。' },
  { key: 'language_lang_cn', label: '语言要求 (Cn)', kind: 'text', group: 'content', derived: true, hint: '语言要求（中文）。' },
  { key: 'language_lang_en', label: '语言要求 (En)', kind: 'text', group: 'content', derived: true, hint: '语言要求（英文）。' },
];

export const JOB_FIELD_KEYS = JOB_FIELDS.map(f => f.key);
export const JOB_CORE_FIELDS = JOB_FIELDS.filter(f => f.core).map(f => f.key);
export const JOB_FIELD_MAP: Record<string, JobFieldDef> = Object.fromEntries(JOB_FIELDS.map(f => [f.key, f]));

function tsType(f: JobFieldDef): string {
  switch (f.kind) {
    case 'number': return 'number | null';
    case 'boolean': return 'boolean | null';
    case 'string[]': return 'string[]';
    case 'enum': return `${Object.keys(f.options || {}).map(o => `"${o}"`).join(' | ')} | null`;
    default: return 'string | null';
  }
}

/** Structurer 提示词里的单个岗位 schema */
/**
 * 字段能不能让 AI 生成（数据部门 10-28《字段需求》）：
 *   verbatim = 必须与原文一致，原文没有就留空，不许推断 / 改写；summary = 可以基于原文总结，原文没有相关信息就留空。
 * 标签类（潜历标签、技能 / 经验标签、证书）各有指定的来源字段，在 job-tagging / qianli-labels 里按来源取，不在这里。
 */
export const JOB_FIELD_RULE: Record<string, 'verbatim' | 'summary'> = {
  name: 'verbatim', location: 'verbatim', address: 'verbatim', country: 'verbatim', province: 'verbatim', city: 'verbatim',
  application_end_date_str: 'verbatim', application_website: 'verbatim', link: 'verbatim', contact_email: 'verbatim', contact_phone: 'verbatim',
  minimum_working_days: 'verbatim', number_of_recruits: 'verbatim', official_publish_date: 'verbatim', organizer: 'verbatim',
  overview: 'verbatim', responsibilities: 'verbatim',
  accept_foreign: 'summary', exp_years: 'summary', gpa_min_requirement: 'summary', grad_window_start: 'summary', grad_window_end: 'summary',
  grade: 'summary', internship_salary_min: 'summary', internship_salary_max: 'summary', salary_unit: 'summary', recruit_process: 'summary',
};
const RULE_NOTE = { verbatim: ' 【原文照录：必须与原文一致；原文没有就留空，不许推断或改写】', summary: ' 【可基于原文总结；原文没有相关信息就留空】' };

export function jobSchemaForPrompt(indent = '            '): string {
  return JOB_FIELDS.filter(f => !f.derived).map(f => `${indent}"${f.key}": <${tsType(f)}> // ${f.label}. ${f.hint}${JOB_FIELD_RULE[f.key] ? RULE_NOTE[JOB_FIELD_RULE[f.key]] : ''}`).join('\n');
}

const isFilled = (v: unknown) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);

/** 核心字段完整度 0-100 */
export function jobCompleteness(job: Record<string, unknown>): number {
  const filled = JOB_CORE_FIELDS.filter(k => isFilled(job[k])).length;
  return Math.round((filled / JOB_CORE_FIELDS.length) * 100);
}

/** 把大模型输出的单个岗位清洗为可入库的字段（类型纠正、枚举校验、空串转 null） */
export function sanitizeJob(raw: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of JOB_FIELDS) {
    const v = raw?.[f.key];
    switch (f.kind) {
      case 'number': {
        const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[, ]/g, ''));
        out[f.key] = Number.isFinite(n) ? n : null;
        break;
      }
      case 'boolean':
        out[f.key] = typeof v === 'boolean' ? v : null;
        break;
      case 'string[]': {
        const arr = Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : [];
        out[f.key] = (f.options ? arr.filter(x => x in f.options!) : arr).slice(0, 30);
        break;
      }
      case 'enum':
        out[f.key] = typeof v === 'string' && f.options && v in f.options ? v : null;
        break;
      case 'date':
        // 2100 年以后的是招聘平台「不限期」的占位值（hotjob 的 3000-01-01），不是真日期
        out[f.key] = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) && +v.trim().slice(0, 4) < 2100 ? v.trim() : null;
        break;
      case 'url':
        // example.com / .test 这类示例域名是模型编的，一律不要（周赞灵 12-22）
        out[f.key] = typeof v === 'string' && /^https?:\/\//i.test(v.trim()) && !/^https?:\/\/([^/]*\.)?(example\.(com|org|net)|[^/]*\.(test|example|invalid))(\/|:|$)/i.test(v.trim()) ? v.trim() : null;
        break;
      default:
        out[f.key] = typeof v === 'string' && v.trim() ? v.trim() : (typeof v === 'number' ? String(v) : null);
    }
  }
  if (out.minimum_working_days !== null) out.minimum_working_days = Math.round(out.minimum_working_days);
  // 最低工作年限：字符串；0 / 不限 / 无要求 / 应届一律留空（数据部门 10-23 #32：没有经验年限的就是空值，不要写 0）
  out.exp_years = normExpYears(out.exp_years);
  out.if_develop_management = isManagementTrainee(out.name);
  return out;
}

/** 管培项目：岗位名里有「管培」两个字（数据部门口径，默认否） */
export const isManagementTrainee = (name: unknown) => /管培/.test(String(name || ''));

/** 工作地点拆成单个城市（「北京、上海」→ 两条）；只有一个地点时原样返回 */
export function splitLocations(loc: unknown): string[] {
  const s = String(loc || '').trim();
  if (!s) return [];
  // 英文地点「San Francisco, CA」里的逗号不是分隔符：只有不含英文字母时才按逗号拆
  const sep = /[A-Za-z]/.test(s) ? /\s*[;；、/|]\s*/ : /\s*[;；、,，/|]\s*|\s+(?:和|及|与)\s+/;
  const parts = s.split(sep).map(x => x.trim()).filter(Boolean);
  return parts.length > 1 ? Array.from(new Set(parts)) : [s];
}

/** 地点比对用的城市名：去掉「总部」「市」这类尾巴（「深圳总部」和「深圳」算同一个地方） */
export const normCity = (loc: unknown) => String(loc || '').trim().toLowerCase().replace(/\s+/g, '').replace(/(总部|总公司|分公司|特别行政区|市)$/, '');

/** 字段值的展示文本（列表 / 详情 / 导出通用） */
export function formatJobValue(key: string, v: any): string {
  if (v === null || v === undefined || v === '') return '';
  const f = JOB_FIELD_MAP[key];
  if (!f) return String(v);
  if (f.region) return regionName(f.region, v);
  if (f.kind === 'boolean') return v ? '是' : '否';
  if (f.kind === 'enum') return f.options?.[v] || String(v);
  // 多值（数组；迁移前的「|」文本也认）：逐个转中文名
  if (f.kind === 'string[]' || (f.options && typeof v === 'string' && v.includes('|'))) return toList(v).map(x => f.options?.[x] || x).join('、');
  return String(v);
}

export function formatSalary(job: Record<string, any>): string {
  const { internship_salary_min: lo, internship_salary_max: hi, salary_currency: cur, salary_unit: per } = job;
  if (lo == null && hi == null) return '';
  const fmt = (n: number) => Number(n).toLocaleString('en-US');
  const range = lo != null && hi != null && Number(lo) !== Number(hi) ? `${fmt(lo)} – ${fmt(hi)}` : fmt(lo ?? hi);
  return `${cur ? `${cur} ` : ''}${range}${per ? ` ${SALARY_PERIOD_LABELS[per] || per}` : ''}`;
}

/**
 * 经验年限统一成数据部门 11-09 的写法：X年 / X年以上 / X年以下 / X-Y年(以上|以下)，按月的换成「个月」，或「不限」。
 * 只写数字的（老数据 "3"、"1-3"）按「最低年限」理解：单个数是「X年以上」，区间是「X-Y年」。认不出数字的留空。
 */
export function normExpYears(v: unknown): string | null {
  const s0 = String(v ?? '').trim();
  if (!s0) return null;
  if (/^(不限|无要求|经验不限|不要求)/.test(s0)) return '不限';
  if (/^(0|0\.0|无|应届|n\/?a)$/i.test(s0.replace(/年|\s/g, ''))) return null;
  const s = s0.replace(/[–—~～〜至到]/g, '-').replace(/\s/g, '');
  const m = s.match(/(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?/);
  if (!m || Number(m[1]) === 0 && !m[2]) return null;
  const unit = /个?月|months?/i.test(s) && !/年|years?/i.test(s) ? '个月' : '年';
  const range = m[2] ? `${m[1]}-${m[2]}` : m[1];
  const q = /以下|以内|不超过|及以下|<|≤/.test(s) ? '以下' : /以上|及以上|或以上|\+|至少|不少于|>|≥/.test(s) ? '以上' : m[2] ? '' : '以上';
  return `${range}${unit}${q}`;
}

