/** 潜历任务建的岗位补提取字段（经验年限 / 学历 / 专业…）再打标签：npx tsx scripts/qianli-structure-backfill.mts [id...] */
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { enrichCreatedJobs } = await import('@/lib/qianli-tasks');
let ids = process.argv.slice(2).map(Number).filter(Boolean);
if (!ids.length) ids = ((await db.from('jobs').select('id').eq('recruit_channel', 'qianli_task').is('if_delete', false)).data || []).map(j => j.id);
const pick = 'id,name,exp_years,education_requirement,education_description,major_requirement,city,job_type';
for (let i = 0; i < ids.length; i += 3) await enrichCreatedJobs(ids.slice(i, i + 3));
const { data } = await db.from('jobs').select(pick).in('id', ids);
console.table(data);
process.exit(0);
