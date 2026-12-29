'use client';

/** 真活台 · 出题人管理页（凭 ?k=<owner_key>，不用登录）：看题、复制参与链接、发布 / 下架、重跑基线、看每个人的报告 */
import { ScalePicker } from '@/components/work/ScalePicker';
import { aiOnly, mainScore } from '@/lib/work/scale';
import { useWorkScale } from '@/lib/work/scale-client';
import { WorkTopBar } from '@/components/work/WorkTopBar';
import { Tour, type TourStep } from '@/components/work/Tour';
import { roleLabel } from '@/lib/work/role-label';
import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';

import { App, Button, ConfigProvider, Input, InputNumber, Segmented, Space, Switch, Tag } from 'antd';
import { timeModeOf } from '@/lib/work/deadline';
/** ISO → datetime-local 输入框的值（本地时间） */
const untilLocal = (iso?: string) => { if (!iso) return ''; const d = new Date(iso); if (isNaN(d.getTime())) return ''; const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); };
import { WorkTaskDetail, ENV_META, envLabel } from '@/components/work/WorkTaskDetail';
import { GenericCompare } from '@/components/work/GenericCompare';

export default function OwnerPage() {
  return <ConfigProvider theme={{ token: { colorPrimary: '#6055f5', borderRadius: 10 } }}><App><Inner /></App></ConfigProvider>;
}

function Inner() {
  const { token } = useParams<{ token: string }>();
  const sp = useSearchParams(); const k = sp.get('k') || '';
  const embed = sp.get('embed') === '1';   // 嵌在对话右边（聊着出任务 / 工作台）：外面已经有框，不再套顶栏
  const { message, modal } = App.useApp();
  const [d, setD] = useState<{ task: any; sessions: any[] } | null>(null);
  const scale = useWorkScale(d?.task?.task?.scale);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [fb, setFb] = useState(''); const [revising, setRevising] = useState(false);
  // 第一次进空间的引导（按浏览器记；顶栏「?」可重看）
  const [tour, setTour] = useState<number | null>(null);
  useEffect(() => { let seen = false; try { seen = localStorage.getItem('work-owner-tour-done') === '1'; } catch {} if (!seen) { const t = setTimeout(() => setTour(0), 900); return () => clearTimeout(t); } }, []);
  const OWNER_TOUR: TourStep[] = [
    { key: 'stats', title: '这是一道题的空间', text: '题名、企业、要找的人、时限，和四个数：多少人参与、多少人交了、平均分、AI 基线。这条链接带管理密钥，可以转给同事，别发给候选人。' },
    { key: 'share', title: '预览、发布、下架', text: '出好的题先是「待发布」。点「预览作答台」看候选人会看到什么；确认了点「发布」，参与链接才生效；之后随时下架。改过题记得「重跑 AI 基线」。' },
    { key: 'revise', title: '调整这个任务', text: '左边直接改岗位名、用时、素材，马上生效；右边把意见写给 AI，它只改提到的部分，其余原样保留，改完留一条修订记录。' },
    { key: 'detail', title: '题的全部', text: '问题与任务、推进步骤、材料包、评分标准、AI 基线、作答情况——分标签看。作答情况里点「看报告」：分「交了什么 / 怎么做的 / 评得怎样」三栏。' },
  ];
  const revise = async () => { if (!fb.trim()) return; setRevising(true); try { const j = await (await fetch(`/api/work/${token}/owner?k=${encodeURIComponent(k)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ feedback: fb }) })).json(); if (!j.ok) throw new Error(j.error); message.success(`改好了：${j.changelog}`, 8); setFb(''); load(); } catch (e: any) { message.error(e.message); } finally { setRevising(false); } };
  const load = useCallback(async () => {
    const j = await (await fetch(`/api/work/${token}/owner?k=${encodeURIComponent(k)}`, { cache: 'no-store' })).json();
    if (!j.ok) { setErr(j.error); return; } setD(j);
  }, [token, k]);
  useEffect(() => { load(); }, [load]);
  const origin = typeof location !== 'undefined' ? location.origin : '';
  const share = `${origin}/work/${token}`;
  // 发布 / 下架先确认一次、请求中锁住按钮、失败照实报（11-13 潜历：没确认就生效；发布后原位变「下架」，连点两下就下架了）
  const [statusBusy, setStatusBusy] = useState(false);
  const setStatus = (status: string) => {
    if (statusBusy) return;
    const pub = status === 'published';
    modal.confirm({
      title: pub ? '发布这个任务？' : '下架这个任务？',
      content: pub ? '发布后参与链接生效，拿到链接的人就能开始做。之后随时可以下架。' : '下架后候选人打不开参与链接；已经交的卷和报告都还在，随时可以重新发布。',
      okText: pub ? '发布' : '下架', okButtonProps: pub ? {} : { danger: true }, cancelText: '再想想',
      onOk: async () => {
        setStatusBusy(true);
        try {
          const j = await (await fetch(`/api/work/${token}/owner?k=${encodeURIComponent(k)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) })).json().catch(() => ({ ok: false }));
          if (!j.ok) throw new Error(j.error || (pub ? '没发布成功，再试一次' : '没下架成功，再试一次'));
          message.success(pub ? '已发布，链接可用' : '已下架'); await load();
        } catch (e: any) { message.error(e.message); } finally { setStatusBusy(false); }
      },
    });
  };
  const rerun = async () => { setBusy(true); try { const j = await (await fetch(`/api/work/${token}/owner?k=${encodeURIComponent(k)}`, { method: 'POST' })).json(); if (!j.ok) throw new Error(j.error); message.success(`AI 基线 ${j.total} 分`); load(); } catch (e: any) { message.error(e.message); } finally { setBusy(false); } };
  if (err) return <div style={{ padding: 40, color: '#c0392b' }}>{err}</div>;
  if (!d) return <div style={{ padding: 40, color: '#888' }}>加载中…</div>;
  const T = d.task;
  const real = d.sessions.filter(s => !s.participant?.preview);   // 出题人自己预览的不算参与（11-13 潜历：待发布的题显示「参与 1」）
  const done = real.filter(s => s.submitted_at); const scored = done.map(s => mainScore(s, scale)).filter((v): v is number => v != null); const avg = scored.length ? Math.round(scored.reduce((a, v) => a + Number(v), 0) / scored.length) : null;
  const env = T.task?.env?.type || 'doc';
  return (
    <div style={{ minHeight: '100vh', background: '#f6f7fb', color: '#1a1a2e' }}>
      {tour != null && <Tour step={tour} steps={OWNER_TOUR} doneLabel="知道了" onStep={setTour} onDone={() => { setTour(null); try { localStorage.setItem('work-owner-tour-done', '1'); } catch {} }} />}
      {!embed && <WorkTopBar active="mine" crumbs={[{ label: '我的真活', href: '/work/mine' }, { label: [T.company_name, T.task?.title || T.role].filter(Boolean).join(' · ') }]}
        crumbRight={<><span>真活空间 · 这条链接带管理密钥，可转给同事</span><button onClick={() => setTour(0)} title="界面说明" style={{ width: 26, height: 24, border: '1px solid #e0e0ee', background: '#fff', borderRadius: 6, cursor: 'pointer', fontWeight: 700, fontSize: 13, color: '#666' }}>?</button></>} />}
      {/* 封面头部：操作台界面做底 */}
      <div style={{ position: 'relative', overflow: 'hidden', background: 'linear-gradient(135deg, #2b2463, #0f6c7a)', color: '#fff' }}>
        <img src={`/work/shot-${env}.png`} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', opacity: .35 }} onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(90deg, rgba(10,12,30,.92) 0%, rgba(10,12,30,.75) 55%, rgba(10,12,30,.4) 100%)' }} />
        <div style={{ position: 'relative', maxWidth: 1080, margin: '0 auto', padding: '30px 20px 26px' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}><Tag color={ENV_META[env]?.color} style={{ margin: 0 }}>{envLabel(T)}</Tag><Tag color={T.status === 'published' ? 'green' : 'default'} style={{ margin: 0 }}>{T.status === 'published' ? '已发布' : T.status === 'archived' ? '已下架' : '待发布'}</Tag></div>
          <h1 style={{ fontSize: 30, margin: '0 0 6px', lineHeight: 1.25 }}>{T.task?.title}</h1>
          <div style={{ opacity: .85 }} title={T.role}>{T.company_name} · {roleLabel(T.role, T.task?.role)} · {T.task?.no_limit ? '不限时' : `${T.task?.soft_limit ? '建议' : '限时'} ${T.task?.time_minutes} 分钟`}{T.task?.open_until ? ` · 开放到 ${new Date(T.task.open_until).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}</div>
          <div data-tour="stats" style={{ display: 'flex', gap: 26, marginTop: 18, flexWrap: 'wrap' }}>
            {[[real.length, '参与'], [done.length, '提交'], [avg ?? '–', '平均分'], ...(aiOnly(scale) ? [] : [[T.baseline?.result?.total ?? '–', 'AI 基线']])].map(([n, l]) => <div key={String(l)}><div style={{ fontSize: 28, fontWeight: 800 }}>{n}</div><div style={{ fontSize: 12, opacity: .8 }}>{l}</div></div>)}
          </div>
        </div>
      </div>
      <div style={{ maxWidth: 1080, margin: '0 auto', padding: '18px 20px 60px' }}>
        {/* 分享区 */}
        <div data-tour="share" style={{ background: '#fff', border: '1px solid #e8e9f0', borderRadius: 14, padding: '14px 18px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
          <div style={{ fontSize: 12, color: '#888', fontWeight: 600 }}>参与链接</div>
          {T.status === 'published' ? <code style={{ fontSize: 13, background: '#f7f8fc', padding: '6px 10px', borderRadius: 8, border: '1px solid #e8e9f0', wordBreak: 'break-all' }}>{share}</code> : <span style={{ fontSize: 13, color: '#8a5a00', background: '#fff7e6', border: '1px solid #ffd591', padding: '6px 10px', borderRadius: 8 }}>{T.status === 'archived' ? '已下架，候选人打不开；需要再开就重新发布' : '待发布：先预览作答台，哪里不对让 AI 改（比如材料提示给多了或少了、时长不合适），确认后点「发布」，候选人才能做'}</span>}
          <Space style={{ marginLeft: 'auto' }}>
            <Button onClick={() => window.open(`/work/${token}?k=${encodeURIComponent(k)}`, '_blank')}>预览作答台</Button>
            {T.status === 'published' ? <><Button type="primary" onClick={() => { navigator.clipboard.writeText(share); message.success('参与链接已复制，发给候选人就能做'); }}>复制参与链接</Button><Button onClick={() => setStatus('archived')} disabled={statusBusy}>下架</Button></> : <Button type="primary" onClick={() => setStatus('published')} loading={statusBusy}>发布</Button>}
            <Button onClick={rerun} loading={busy}>重跑 AI 基线</Button>
            <GenericCompare token={token} ownerKey={k} task={T} />
          </Space>
        </div>
        {/* 调整这个任务（11-05 重排）：以前改岗位名 / 用时藏在下面的表格里、加删素材在「材料包」标签、AI 修订又单独一块——
            用户要改一样东西得先知道它在哪。现在一张卡：左边直接改（马上生效），右边让 AI 改任务内容 */}
        <div data-tour="revise" style={{ background: '#fff', border: '1px solid #e8e9f0', borderRadius: 14, padding: '14px 18px', marginBottom: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 10 }}>调整这个任务</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 18 }}>
            <QuickSettings T={T} token={token} k={k} onSaved={load} />
            <div>
              <div style={{ fontSize: 12.5, color: '#888', fontWeight: 600, marginBottom: 6 }}>让 AI 改任务内容 · 约 1 分钟</div>
              <Input.TextArea value={fb} onChange={e => setFb(e.target.value)} placeholder="比如：缺口补位那条标准太宽，要求按月给出具体调拨量；材料 m3 的良率改成 78%；去掉邮件这个交付物" autoSize={{ minRows: 2, maxRows: 5 }} style={{ flex: 1, minWidth: 320 }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8, flexWrap: 'wrap' }}>
                <Button type="primary" loading={revising} onClick={revise} disabled={!fb.trim()}>按意见修订</Button>
                <span style={{ fontSize: 12, color: '#888', flex: 1, minWidth: 200 }}>没提到的原样保留；改完要重跑 AI 基线。和在聊天里提意见是同一个 AI。{!T.baseline ? ' 现在没有基线。' : ''}</span>
              </div>
              {!!T.task?.revisions?.length && <div style={{ marginTop: 10, fontSize: 12.5, color: '#444', background: '#fafbff', border: '1px solid #e8e9f0', borderRadius: 10, padding: '8px 12px' }}><b>修订记录</b>{T.task.revisions.slice(-3).reverse().map((r: any, i: number) => <div key={i} style={{ marginTop: 4 }}><span style={{ color: '#999' }}>{String(r.at).slice(5, 16).replace('T', ' ')}</span> · 意见：{r.feedback} <span style={{ color: '#6055f5' }}>→ {r.changelog}</span></div>)}</div>}
            </div>
          </div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e8e9f0', borderRadius: 14, padding: '8px 18px 18px' }}>
          <div data-tour="detail"><WorkTaskDetail task={T} sessions={d.sessions} shareLink={share} notes={T.notes} defaultTab={real.length ? 's' : 'p'} ownerKey={k} inlineEdit={false} onChanged={load} /></div>
        </div>
      </div>
    </div>
  );
}

/** 直接改、马上生效：标题、岗位名、限时、到点交卷；素材的加删在「材料包」里（点了就切过去）；最下面删除这道题（11-10） */
function QuickSettings({ T, token, k, onSaved }: { T: any; token: string; k: string; onSaved: () => void }) {
  const { message } = App.useApp();
  const [title, setTitle] = useState<string>(T.task?.title || ''); useEffect(() => setTitle(T.task?.title || ''), [T.task?.title]);
  const [role, setRole] = useState<string>(T.role || ''); const [mins, setMins] = useState<number>(Number(T.task?.time_minutes) || 60); const [busy, setBusy] = useState('');
  useEffect(() => { setRole(T.role || ''); setMins(Number(T.task?.time_minutes) || 60); }, [T.role, T.task?.time_minutes]);
  const [until, setUntil] = useState<string>(untilLocal(T.task?.open_until)); useEffect(() => setUntil(untilLocal(T.task?.open_until)), [T.task?.open_until]);
  const [resub, setResub] = useState<number>(Number(T.task?.resubmit) || 0); useEffect(() => setResub(Number(T.task?.resubmit) || 0), [T.task?.resubmit]);
  const save = async (body: any, what: string) => {
    setBusy(what);
    try { const j = await (await fetch(`/api/work/${token}/owner?k=${encodeURIComponent(k)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json(); if (!j.ok) throw new Error(j.error || '没改成'); message.success(what === '到点提交' || what === '标题' ? '改好了，候选人那边马上生效' : `${what}改好了，任务书里的写法也一起换了`); onSaved(); }
    catch (e: any) { message.error(e.message); } finally { setBusy(''); }
  };
  const mats = T.materials || []; const files = mats.filter((m: any) => m.kind === 'file').length;
  const row: React.CSSProperties = { display: 'grid', gridTemplateColumns: '92px 1fr', gap: 10, alignItems: 'center', padding: '6px 0' };
  const lab: React.CSSProperties = { fontSize: 13, color: '#666' };
  return (
    <div>
      <div style={{ fontSize: 12.5, color: '#888', fontWeight: 600, marginBottom: 6 }}>直接改 · 马上生效</div>
      <div style={row}><span style={lab}>标题</span><Space.Compact style={{ width: '100%' }}><Input value={title} onChange={e => setTitle(e.target.value)} maxLength={100} onPressEnter={() => title.trim().length >= 2 && title !== T.task?.title && save({ title }, '标题')} /><Button disabled={title.trim().length < 2 || title === T.task?.title} loading={busy === '标题'} onClick={() => save({ title }, '标题')}>保存</Button></Space.Compact></div>
      <div style={row}><span style={lab} title="岗位名，或一句话写要找什么样的人">岗位</span><Space.Compact style={{ width: '100%' }}><Input value={role} onChange={e => setRole(e.target.value)} maxLength={120} onPressEnter={() => role.trim() && role !== T.role && save({ role }, '岗位名')} /><Button disabled={!role.trim() || role === T.role} loading={busy === '岗位名'} onClick={() => save({ role }, '岗位名')}>保存</Button></Space.Compact></div>
      <div style={row}><span style={lab}>时间</span><Segmented size="small" value={timeModeOf(T.task)} onChange={v => save({ time_mode: v }, '时间方式')} options={[{ value: 'limit', label: '限时' }, { value: 'suggest', label: '建议时长' }, { value: 'none', label: '不限时' }]} /></div>
      {timeModeOf(T.task) !== 'none' && <div style={row}><span style={lab}>{timeModeOf(T.task) === 'limit' ? '限时' : '建议时长'}</span><Space.Compact><InputNumber min={15} max={240} step={5} value={mins} onChange={v => setMins(Number(v) || mins)} suffix="分钟" style={{ width: 130 }} /><Button disabled={mins === Number(T.task?.time_minutes)} loading={busy === '用时'} onClick={() => save({ time_minutes: mins }, '用时')}>保存</Button></Space.Compact></div>}
      <div style={{ ...row, paddingTop: 0 }}><span /><span style={{ fontSize: 12.5, color: '#888' }}>{timeModeOf(T.task) === 'limit' ? '时间一到自动提交，不能再改；可以在作答名单里给某个人加时、或让他接着做' : timeModeOf(T.task) === 'suggest' ? '到点不收，可以接着做，用时照实记录' : '不写时长、不计时，谁来做、做多久都行（像 Kaggle）；名单里看每个人实际投入多久'}</span></div>
      <div style={row}><span style={lab} title="过了这个时间不再开始新的作答，没提交的到点收；不设就一直开放，直到下架">开放到</span><Space.Compact><Input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} style={{ width: 210 }} /><Button disabled={until === untilLocal(T.task?.open_until)} loading={busy === '开放到'} onClick={() => save({ open_until: until ? new Date(until).toISOString() : null }, '开放到')}>保存</Button>{T.task?.open_until && <Button onClick={() => { setUntil(''); save({ open_until: null }, '开放到'); }}>不设</Button>}</Space.Compact></div>
      <div style={row}><span style={lab} title="候选人提交后看到报告，可以自己重新打开、改了再提交；每次重新评估、重新排同题名次（每次评估都要花钱）">自己再提交</span><Space.Compact><InputNumber min={0} max={50} value={resub} onChange={v => setResub(Number(v) || 0)} suffix="次" style={{ width: 110 }} /><Button disabled={resub === (Number(T.task?.resubmit) || 0)} loading={busy === '再提交'} onClick={() => save({ resubmit: resub }, '再提交')}>保存</Button></Space.Compact><span /></div>
      <div style={{ ...row, paddingTop: 0 }}><span /><span style={{ fontSize: 12.5, color: '#888' }}>0 = 提交一次就结束（默认）</span></div>
      <div style={row}><span style={lab}>名次</span><span style={{ fontSize: 13, color: '#666', display: 'flex', flexWrap: 'wrap', gap: 14 }}><span><Switch size="small" checked={!!T.task?.show_rank} loading={busy === '名次'} onChange={v => save({ show_rank: v }, '名次')} style={{ marginRight: 6 }} />候选人看得到自己同题第几</span><span><Switch size="small" checked={!!T.task?.public_board} loading={busy === '排行榜'} onChange={v => save({ public_board: v }, '排行榜')} style={{ marginRight: 6 }} />公开排行榜{T.task?.public_board && <> · <a href={`/work/${token}/board`} target="_blank" rel="noreferrer">打开</a></>}</span></span></div>
      <div style={{ ...row, alignItems: 'start' }}><span style={{ ...lab, paddingTop: 6 }} title="这个任务的报告和排名看哪部分；已经出的报告不受影响，要按新方式重算在作答名单上补算">评分方式</span><ScalePicker compact value={T.task?.scale} disabled={busy === '评分方式'} onChange={v => save({ scale: v }, '评分方式')} /></div>
      <div style={row}><span style={lab}>素材</span><span style={{ fontSize: 13 }}>{mats.length} 份{files ? `（上传的文件 ${files} 个）` : ''} · <a onClick={() => { window.dispatchEvent(new CustomEvent('work-tab', { detail: 'm' })); document.querySelector('[data-tour="detail"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>加删素材 →</a></span></div>
      <div style={row}><span style={lab}>删除</span><span style={{ fontSize: 13, color: '#888' }}><a style={{ color: '#c0392b' }} onClick={async () => { if (!confirm(`删除「${T.task?.title}」？\n从「我的真活」里拿掉，参与链接马上失效，候选人打不开。已有的作答和报告不会丢，要找回请联系我们。`)) return; const j = await (await fetch(`/api/work/${token}/owner?k=${encodeURIComponent(k)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'deleted' }) })).json(); if (!j.ok) return message.error(j.error || '没删掉'); message.success('删掉了'); setTimeout(() => { location.href = '/work/mine'; }, 700); }}>删除这个任务</a> · 只想暂停用上面的「下架」</span></div>
    </div>
  );
}

