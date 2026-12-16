/**
 * 每日签到（按豆包电脑版的链路，并加防重复 + 复查）。
 *
 * 电脑版登录拿到启动接口下发的 ug_campaign_info.campaign_group_code 后，
 * 直接把它当 scene 调 /alice/ug/campaign/landing/checkin，并以 data.checked_in 判成功；
 * 不要求 task_status === 2。这里只在详情确认当天未签时才 POST，签后再读详情复查发放。
 *
 * `checked_in: false` 按「今天已签」处理：电脑版重复点按钮也走同一条请求，
 * 服务端正常返回但 checked_in 为 false，不是失败。
 */
const {  ProviderError  } = require('./errors.js')
/** 签到活动组兜底值。实际以 launch 返回的为准 */
const CAMPAIGN_SCENE = 'pc_incentive_task_mvp_v3'
/** 签到任务的 campaign_code */
const SIGNIN_TASK = 'daily_signin'
const DETAIL_PATH = '/alice/ug/campaign/v3/detail/'
const BASIC_LAUNCH_PATH = '/alice/basic/launch'
const LANDING_CHECKIN_PATH = '/alice/ug/campaign/landing/checkin'

/** 从 launch 里读这个账号实际投放的活动组 */
function campaignGroup(launch) {
  const fromUg = launch?.ug_campaign_info?.campaign_group_code
    ?? launch?.ug_campaign_info?.campaignGroupCode
  const fromEntry = launch?.activity_entry?.campaign_group_code
    ?? launch?.activity_entry?.campaignGroupCode
  return String(fromUg ?? fromEntry ?? '').trim()
}

function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

/**
 * 从活动详情里读签到状态。
 *
 * 优先找 `daily_signin`；找不到时退而找任何一个带 `daily_checkin` 的任务。
 * @returns {{ found: boolean, claimed?: boolean, points?: number, streak?: number, claimable?: boolean, status?: number }}
 */
function readCheckin(detail) {
  const data = detail?.data ?? detail
  const tasks = Array.isArray(data?.tasks) ? data.tasks
    : Array.isArray(data?.campaign_group?.tasks) ? data.campaign_group.tasks
      : []
  const withDaily = tasks.filter((t) => t?.daily_checkin)
  const task = withDaily.find((t) => t.campaign_code === SIGNIN_TASK) ?? withDaily[0]
  if (!task) return { found: false }

  const daily = task.daily_checkin
  // task_status 2 才是可领取；1 是「未满足条件」，daily_signin 没投放时就是 1
  const status = Number(task.task_status)
  return {
    found: true,
    group: String(task.campaign_group_code ?? CAMPAIGN_SCENE),
    claimed: daily.checked_in_today === true,
    points: num(daily.reward?.reward_amount),
    streak: num(daily.continuous_days),
    lastDate: daily.last_checkin_date ? String(daily.last_checkin_date) : undefined,
    claimable: status === 2,
    status,
  }
}

/**
 * 找这个账号的签到活动组。电脑版用 /alice/basic/launch 的 ug_campaign_info；
 * 不是所有账号都下发，空的时候退回默认活动组再查（issue #23）。
 */
async function resolveGroup(session) {
  let group = campaignGroup(session.launch)
  if (!group) {
    try { group = campaignGroup(await session.json(BASIC_LAUNCH_PATH, {})) }
    catch (error) { if (error?.signIn) throw error }
  }
  if (!group) {
    try { group = campaignGroup(await session.json('/alice/user/launch', {})) }
    catch (error) { if (error?.signIn) throw error }
  }
  return group || CAMPAIGN_SCENE
}

/**
 * 执行签到：先只读详情防重复，未签才按电脑版链路 POST 一次，签后复查确认发放。
 *
 * 参考仓库把写入完全禁掉，是因为 Web 会话直接 POST 会拿到 710010702 并吃掉当天额度；
 * 这里用的是 CDP 浏览器登录 + PC 口径的 session，实测能签。但仍然不盲目 POST：
 * 已签就直接回报，POST 后复查详情，避免"看似成功实际没发放"被当成成功。
 *
 * @returns magpie 的 checkin 结果：{ outcome, credit?, streak?, message? }
 */
async function checkin(session) {
  try {
    await session.ready()

    const group = await resolveGroup(session)

    // 详情只用来防重复和取奖励数值；查不到不挡签到（电脑版本身不依赖详情）。
    const readState = async () => {
      try {
        return readCheckin(await session.json(DETAIL_PATH, { campaign_group_code: group }))
      } catch {
        return undefined
      }
    }

    const before = await readState()
    if (before?.claimed) {
      return {
        outcome: 'done',
        ...(before.points !== undefined ? { credit: before.points } : {}),
        ...(before.streak !== undefined ? { streak: before.streak } : {}),
        message: `今天已签到${before.streak ? `，连续 ${before.streak} 天` : ''}`,
      }
    }

    // 电脑版点签到按钮时发的就是这一条：scene = campaign_group_code。
    try {
      const result = await session.json(LANDING_CHECKIN_PATH, { scene: group })
      if (result?.checked_in === false) {
        // 重复点也会正常返回，只是 checked_in=false（当天已经签过）。
        return { outcome: 'done', message: '今天已签到' }
      }
      if (result?.checked_in !== true) {
        return { outcome: 'failed', message: '签到请求没有返回签到状态' }
      }
    } catch (error) {
      if (error instanceof ProviderError && error.signIn) {
        return { outcome: 'failed', message: `登录已失效：${error.message}` }
      }
      return { outcome: 'failed', message: `签到失败：${String(error?.message || error).slice(0, 240)}` }
    }

    // POST 回 true 只说明请求被接受；复查详情确认额度真的发放了。
    const after = await readState()
    if (after === undefined) {
      return { outcome: 'claimed', message: '签到成功（详情暂不可读，未复查发放状态）' }
    }
    if (!after.claimed) {
      return { outcome: 'failed', message: '签到请求已提交，但复查未确认发放，请稍后在额度面板核对' }
    }
    return {
      outcome: 'claimed',
      ...(after.points !== undefined ? { credit: after.points } : {}),
      ...(after.streak !== undefined ? { streak: after.streak } : {}),
      message: `签到成功${after.streak ? `，连续 ${after.streak} 天` : ''}`,
    }
  } catch (error) {
    return { outcome: 'failed', message: String(error?.message || error).slice(0, 300) }
  }
}

const _internal = { DETAIL_PATH, BASIC_LAUNCH_PATH, LANDING_CHECKIN_PATH, campaignGroup, resolveGroup, readCheckin }

module.exports = { CAMPAIGN_SCENE, SIGNIN_TASK, campaignGroup, readCheckin, checkin, _internal }
