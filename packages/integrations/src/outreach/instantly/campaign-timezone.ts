import { CreateAISalesAgentConfigOutreachSettingsCampaignScheduleSchedulesInnerTimezone as timezones } from "@instantlyai/sdk";
import type { SendingCampaignDay } from "@provena/application";
import { resolveSendingDayWindow } from "@provena/domain";

const name = "Provena authorized day";
const taggedName = `${name} [tz=`;
type ProviderTimezone = (typeof timezones)[keyof typeof timezones];

function window(day: SendingCampaignDay, timeZone: string) {
  const minute = (value: string) => {
    const [hour, minutes] = value.split(":").map(Number);
    return hour! * 60 + minutes!;
  };
  // Only the explicit day's window is resolved here. These count operands do
  // not calculate an allowance or replace the application's stored policy.
  const result = resolveSendingDayWindow(day.policyDay, {
    dailyCap: day.totalDailyLimit,
    rampStart: day.totalDailyLimit,
    rampIncrement: 1,
    rampRestartDays: 1,
    timeZone,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    windowStartMinute: minute(day.from),
    windowEndMinute: minute(day.to),
  });
  return result.status === "available" ? result.value : null;
}

function equivalent(day: SendingCampaignDay, timezone: string) {
  const requested = window(day, day.timezone);
  const provider = window(day, timezone);
  return (
    requested !== null &&
    provider !== null &&
    requested.opensAt === provider.opensAt &&
    requested.closesAt === provider.closesAt
  );
}

/** Instantly's enum uses representative zones (for example Asia/Dili for UTC+9).
 * Translate only when the exact authorized date/window has identical instants;
 * never assume two zones remain equivalent on another date or across DST. */
export function encodeCampaignTimezone(day: SendingCampaignDay): {
  timezone: ProviderTimezone;
  name: string;
} | null {
  const choices = Object.values(timezones);
  const exact = choices.find((value) => value === day.timezone);
  if (exact !== undefined) return { timezone: exact, name };
  const timezone = choices.find((value) => equivalent(day, value));
  return timezone === undefined
    ? null
    : {
        timezone,
        name: `${taggedName}${day.timezone}]`,
      };
}

/** The marker retains policy identity, but proves nothing by itself. A changed
 * provider zone/timing must still resolve to the same physical sending window. */
export function decodeCampaignTimezone(
  day: SendingCampaignDay,
  scheduleName: string | undefined,
): SendingCampaignDay | null {
  if (!scheduleName?.startsWith(taggedName)) return day;
  const policyZone = scheduleName.slice(taggedName.length, -1);
  if (
    !scheduleName.endsWith("]") ||
    policyZone.length < 1 ||
    policyZone.length > 100
  )
    return null;
  const requested = { ...day, timezone: policyZone };
  return equivalent(requested, day.timezone) ? requested : null;
}
