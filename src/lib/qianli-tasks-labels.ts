/** 潜历实战任务认领状态（页面和服务端共用，不引服务端依赖） */
export const MATCH_STATUS: Record<string, { label: string; color: string }> = {
  pending: { label: '待处理', color: 'default' }, linked: { label: '认上已有岗位', color: 'green' }, created: { label: '新建了岗位', color: 'blue' },
  need_company: { label: '企业没认上', color: 'orange' }, ambiguous: { label: '候选不止一个', color: 'gold' }, archived: { label: '任务已下架', color: 'default' }, ignored: { label: '不收', color: 'default' },
};
