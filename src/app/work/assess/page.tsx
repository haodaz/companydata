import { redirect } from 'next/navigation';

/** 员工 AI 能力盘点的介绍页搬到企业版名下了（12-29：盘点是企业工作台里的一个项目，不单开一套页面） */
export default function AssessIntroMoved() {
  redirect('/workspace/assess');
}
