/** 录「从零建项目」那段时把示例项目 shili-2026 暂时从示例集团名下挂起 / 恢复：npx tsx --env-file=.env.local scripts/assess-demo-hold.mts hold|restore */
import { supabaseAdmin as db } from '@/lib/supabase';
const ORG = '7402152e-7a88-4597-88d6-1c59f1d99a8b';
const { data: p } = await db.from('work_projects').select('id, config').eq('share_token', 'shili-2026').single();
const on = process.argv[2] === 'hold';
await db.from('work_projects').update({ config: { ...p!.config, org_id: on ? `hold:${ORG}` : ORG } }).eq('id', p!.id);
console.log(on ? '已挂起' : '已恢复', 'shili-2026');
