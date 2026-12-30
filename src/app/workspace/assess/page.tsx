import { Welcome } from '@/components/ws/Welcome';

/** 企业版里的「员工 AI 能力盘点」介绍页（12-29）：公开，登录后进企业工作台 /workspace */
export const metadata = { title: '百业 AI 企业版 · 全公司谁会用 AI 干活，一次盘清' };
export default function WorkspaceAssessWelcome() { return <Welcome edition="assess" />; }
