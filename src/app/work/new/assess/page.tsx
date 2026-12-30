import { redirect } from 'next/navigation';

/** 新建盘点不再填表：在企业工作台里说一句，AI 带着做（12-29） */
export default function NewAssessMoved() {
  redirect('/workspace');
}
