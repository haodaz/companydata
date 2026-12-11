'use client';

/**
 * 潜历实战任务（迁移 080）：潜历的每个实战任务对应一个真实岗位，进岗位库后数据平台同步到机会库。
 * 这里看每个任务认到了哪个岗位；认不上的（企业没认上 / 同名岗位好几个）由数据员指定。
 * 任务来路：拉潜历 feed（配了地址才有）、潜历推送、在这里贴 JSON。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { App, Button, Input, InputNumber, Modal, Popconfirm, Segmented, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { ApiOutlined, CloudDownloadOutlined, ImportOutlined, ReloadOutlined } from '@ant-design/icons';
import { PageHeader, Panel } from '@/components/admin/PageHeader';
import { CompanyPicker, PickedCompany } from '@/components/admin/CompanyPicker';
import { MATCH_STATUS } from '@/lib/qianli-tasks-labels';

const { Text, Paragraph } = Typography;
const KIND: Record<string, string> = { campus_fulltime: '校招全职', company_internship: '公司实习', social_position: '社招' };
const UNIT: Record<string, string> = { per_hour: '/时', per_day: '/天', per_week: '/周', per_month: '/月', per_year: '/年', per_project: '/项目' };
const api = (body: any) => fetch('/api/admin/qianli-tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

export default function QianliTasks() {
  const { message } = App.useApp();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [feed, setFeed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState<string | null>(null);
  const [cand, setCand] = useState<{ task: any; list: any[] } | null>(null);
  const [pick, setPick] = useState<{ task: any; company: PickedCompany | null; name: string } | null>(null);
  const [linkId, setLinkId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const p = new URLSearchParams(); if (status) p.set('status', status); if (q.trim()) p.set('q', q.trim());
    const j = await (await fetch(`/api/admin/qianli-tasks?${p}`)).json().catch(() => ({ ok: false, error: '读取失败' }));
    if (j.ok) { setRows(j.data); setCounts(j.counts || {}); setFeed(!!j.feedConfigured); setErr(''); } else setErr(j.error);
    setLoading(false);
  }, [status, q]);
  useEffect(() => { load(); }, [load]);

  const report = (j: any) => {
    if (!j.ok) return message.error(j.error);
    const parts = Object.entries(j.result || {}).map(([k, n]) => `${MATCH_STATUS[k]?.label || k} ${n}`);
    message.success(`收到 ${j.received} 个任务${j.invalid ? `（${j.invalid} 个缺任务 ID 跳过）` : ''}：${parts.join('、') || '无变化'}${j.errors?.length ? `；出错 ${j.errors.length} 个` : ''}`, 6);
    if (j.errors?.length) console.warn(j.errors);
    load();
  };
  const manual = async (task_id: string, op: string, arg?: any) => {
    setBusy(true);
    const j = await api({ action: 'manual', task_id, op, arg });
    setBusy(false);
    if (j.ok) { message.success(`已处理：${MATCH_STATUS[j.status]?.label || j.status}`); load(); return true; }
    message.error(j.error); return false;
  };
  const openCand = async (task: any) => {
    const j = await (await fetch(`/api/admin/qianli-tasks?candidates=${encodeURIComponent(task.task_id)}`)).json();
    setLinkId(null); setCand({ task, list: j.data || [] });
  };

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <div>
      <PageHeader title="潜历实战任务" icon={<ApiOutlined />}
        description="潜历每个实战任务对应一个真实岗位。任务进来后自动认岗位：认上已有岗位就把任务 ID 挂上去（不改岗位内容），认不上就新建岗位（待审核）。数据平台同步岗位时带上任务 ID，进机会库。"
        extra={<Space>
          <Tooltip title={feed ? '从潜历拉一次已发布任务' : '还没配潜历 feed 地址，先用「贴任务」'}><Button icon={<CloudDownloadOutlined />} disabled={!feed} loading={busy} onClick={async () => { setBusy(true); report(await api({ action: 'pull' })); setBusy(false); }}>拉潜历任务</Button></Tooltip>
          <Button type="primary" icon={<ImportOutlined />} onClick={() => setPaste('')}>贴任务</Button>
        </Space>} />
      <Panel>
        <Space wrap style={{ marginBottom: 14 }}>
          <Segmented value={status} onChange={v => setStatus(String(v))}
            options={[{ label: `全部 ${total}`, value: '' }, ...Object.entries(MATCH_STATUS).map(([value, m]) => ({ label: `${m.label} ${counts[value] || 0}`, value }))]} />
          <Input.Search allowClear placeholder="任务 ID / 企业 / 岗位" style={{ width: 240 }} onSearch={setQ} />
          <Button icon={<ReloadOutlined />} onClick={load} />
        </Space>
        {err ? <Text type="danger">{err}</Text> : (
          <Table size="small" rowKey="task_id" loading={loading} dataSource={rows} pagination={{ pageSize: 30, showSizeChanger: false }}
            expandable={{
              expandedRowRender: (r: any) => (
                <div style={{ display: 'grid', gap: 6, maxWidth: 960 }}>
                  {r.title && <div><Text type="secondary">任务标题：</Text>{r.title}</div>}
                  {r.responsibilities && <div><Text type="secondary">岗位说明：</Text><Paragraph style={{ whiteSpace: 'pre-wrap', margin: 0 }} ellipsis={{ rows: 4, expandable: true }}>{r.responsibilities}</Paragraph></div>}
                  {r.experience_req && <div><Text type="secondary">经验要求：</Text>{r.experience_req}</div>}
                  {r.application_end && <div><Text type="secondary">申请截止：</Text>{r.application_end}</div>}
                  <div><Text type="secondary">处理说明：</Text>{r.match_note || '—'}{r.handled_by && <Text type="secondary">（{r.handled_by}）</Text>}</div>
                  <div><Text type="secondary">来路：</Text>{({ feed: '拉 feed', push: '潜历推送', manual: '人工贴' } as any)[r.via] || r.via || '—'}　<Text type="secondary">企业平方 ID：</Text>{r.company_flora_id || '—'}{r.share_token && <>　<Text type="secondary">任务 token：</Text>{r.share_token}</>}</div>
                </div>
              ),
            }}
            columns={[
              { title: '任务 ID', dataIndex: 'task_id', width: 150, render: (v: string) => <Text copyable style={{ fontSize: 12 }}>{v}</Text> },
              { title: '企业', dataIndex: 'company_name', width: 170, render: (v: string, r: any) => r.company_id ? <a href={`/admin/db-company/${r.company_id}`} target="_blank" rel="noreferrer">{r.companies?.name || v}</a> : <Text type="secondary">{v || '—'}</Text> },
              { title: '岗位 / 城市', dataIndex: 'role', render: (v: string, r: any) => <div>{v || '—'}<div><Text type="secondary" style={{ fontSize: 12 }}>{[KIND[r.jd_kind] || r.jd_kind, r.jd_city, r.salary_min || r.salary_max ? `${r.salary_min ?? ''}–${r.salary_max ?? ''}${UNIT[r.salary_unit] || ''}` : ''].filter(Boolean).join(' · ')}</Text></div></div> },
              { title: '认到的岗位', dataIndex: 'job_id', width: 200, render: (v: number, r: any) => v ? <a href={`/admin/db-job/${v}`} target="_blank" rel="noreferrer">#{v} {r.jobs?.name}{r.jobs?.human_review_status === 'review' && <Tag color="orange" style={{ marginLeft: 4 }}>待审核</Tag>}</a> : <Text type="secondary">—</Text> },
              { title: '状态', dataIndex: 'match_status', width: 120, render: (v: string, r: any) => <Tooltip title={r.match_note}><Tag color={MATCH_STATUS[v]?.color}>{MATCH_STATUS[v]?.label || v}</Tag></Tooltip> },
              { title: '处理', width: 230, render: (_: any, r: any) => r.match_status === 'archived' ? <Text type="secondary">潜历已下架</Text> : (
                <Space size={4} wrap>
                  {!r.company_id && <Button size="small" onClick={() => setPick({ task: r, company: null, name: r.company_name || '' })}>指定企业</Button>}
                  {r.company_id && <Button size="small" onClick={() => openCand(r)}>挑岗位</Button>}
                  {r.company_id && !r.job_id && <Popconfirm title="按任务信息新建一个岗位（待审核）？" onConfirm={() => manual(r.task_id, 'create')}><Button size="small">新建岗位</Button></Popconfirm>}
                  {r.match_status !== 'ignored' && <Popconfirm title="这个任务不进岗位库？" onConfirm={() => manual(r.task_id, 'ignore')}><Button size="small" type="text">不收</Button></Popconfirm>}
                  {['ignored', 'linked', 'created'].includes(r.match_status) && <Popconfirm title="把任务从现在的岗位上拿下来，重新自动认？" onConfirm={() => manual(r.task_id, 'reset')}><Button size="small" type="text">重认</Button></Popconfirm>}
                </Space>
              ) },
            ]} />
        )}
      </Panel>

      <Modal title="贴潜历任务" open={paste !== null} onCancel={() => setPaste(null)} okText="导入并自动认岗位" confirmLoading={busy} width={720}
        onOk={async () => {
          let tasks: any;
          try { tasks = JSON.parse(paste || ''); } catch { return message.error('不是合法的 JSON'); }
          setBusy(true); const j = await api({ action: 'import', tasks }); setBusy(false);
          if (j.ok) setPaste(null);
          report(j);
        }}>
        <Paragraph type="secondary" style={{ fontSize: 13 }}>
          贴任务数组（或 <code>{'{ "data": [...] }'}</code>），字段按潜历任务：<code>flora_external_id</code>（必填）、<code>company_flora_external_id</code>、<code>company_name</code>、<code>role</code>、<code>jd_kind</code>、<code>jd_city</code>、<code>jd_salary_min / max / unit</code>、<code>jd_responsibilities</code>、<code>jd_experience_req</code>、<code>status</code>。潜历接口详情里 <code>jd</code> 嵌套的写法也认。同一个任务 ID 再贴一次会更新。
        </Paragraph>
        <Input.TextArea rows={14} value={paste || ''} onChange={e => setPaste(e.target.value)} placeholder='[{"flora_external_id":"o9y...","company_name":"美团","role":"产品经理实习生","jd_kind":"company_internship","jd_city":"北京","status":"published"}]' style={{ fontFamily: 'monospace', fontSize: 12 }} />
      </Modal>

      <Modal title={`挑岗位：${cand?.task.role || ''}（${cand?.task.jd_city || '城市未写'}）`} open={!!cand} onCancel={() => setCand(null)} footer={null} width={720}>
        {cand && (
          <div style={{ display: 'grid', gap: 10 }}>
            <Table size="small" rowKey="id" pagination={false} dataSource={cand.list} locale={{ emptyText: '同企业下没有同名同城的岗位' }}
              columns={[
                { title: '岗位', render: (_: any, j: any) => <a href={`/admin/db-job/${j.id}`} target="_blank" rel="noreferrer">#{j.id} {j.name}</a> },
                { title: '地点', dataIndex: 'location', width: 120 },
                { title: '已挂任务', dataIndex: 'qianli_task_ids', width: 120, render: (v: string) => v ? v.split('|').length : 0 },
                { title: '', width: 80, render: (_: any, j: any) => <Button size="small" type="primary" loading={busy} onClick={async () => { if (await manual(cand.task.task_id, 'link', j.id)) setCand(null); }}>挂这个</Button> },
              ]} />
            <Space>
              <Text type="secondary">或按岗位编号挂：</Text>
              <InputNumber placeholder="岗位 id" value={linkId} onChange={v => setLinkId(v as number)} style={{ width: 140 }} />
              <Button disabled={!linkId} loading={busy} onClick={async () => { if (await manual(cand.task.task_id, 'link', linkId)) setCand(null); }}>挂上</Button>
            </Space>
          </div>
        )}
      </Modal>

      <Modal title={`指定企业：${pick?.task.company_name || ''}`} open={!!pick} onCancel={() => setPick(null)} okText="确定，再自动认岗位" okButtonProps={{ disabled: !pick?.company?.id }} confirmLoading={busy}
        onOk={async () => { if (pick?.company?.id && await manual(pick.task.task_id, 'company', pick.company.id)) setPick(null); }}>
        <Paragraph type="secondary" style={{ fontSize: 13 }}>企业库里找到这家企业（没有的话先去企业实体库建档）。</Paragraph>
        {pick && <CompanyPicker size="middle" value={pick.name} onChange={name => setPick({ ...pick, name })} picked={pick.company} onPick={c => setPick({ ...pick, company: c })} placeholder="搜企业名" />}
      </Modal>
    </div>
  );
}
