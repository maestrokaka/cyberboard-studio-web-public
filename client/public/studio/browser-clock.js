(function (global) {
 'use strict';

 const protocol = global.StudioBrowserProtocol;

 async function set(channel) {
  const now = new Date();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const offsetMinutes = -now.getTimezoneOffset();
  const offsetHours = Math.trunc(offsetMinutes / 60);
  // CYBERBOARD accepts whole offset hours. Fold the remaining minutes into epoch seconds.
  const offsetRemainderSeconds = (offsetMinutes - offsetHours * 60) * 60;
  const seconds = Math.floor(now.getTime() / 1000) + offsetRemainderSeconds;
  protocol.require(protocol.integer(seconds, -0x80000000, 0x7fffffff), 'time_out_of_range', '电脑时间超出键盘时钟支持的范围。');

  const payload = new Uint8Array(6);
  new DataView(payload.buffer).setInt32(0, seconds, false);
  payload[4] = offsetMinutes > 0 ? 0 : offsetMinutes < 0 ? 1 : 2;
  payload[5] = Math.abs(offsetHours);

  const reply = await channel.query(1, 3, payload, 2000);
  protocol.require(reply[2] === 1, 'time_ack_failed', '键盘未确认时间同步，请重新检查连接。');
  return {success: true, deviceAck: true, readback: 'unavailable', timezone, syncedAt: now.toISOString()};
 }

 global.StudioBrowserClock = {set};
 if (typeof module !== 'undefined') module.exports = global.StudioBrowserClock;
})(typeof window === 'undefined' ? globalThis : window);
