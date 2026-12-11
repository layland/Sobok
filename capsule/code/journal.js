import http from 'http';
import config from 'config';
import secret from 'secret';

const unknown = '저장 상태를 확인할 수 없어요. 다시 말하기 전에 일지를 확인해 주세요.';

export default function record(action, amount) {
  if (action === 'feed' && (!Number.isInteger(amount) || amount <= 0)) {
    return '분유를 몇 밀리리터 먹였어요?';
  }
  try {
    const base = config.get('journal.url');
    const key = secret.get('journal.voiceKey');
    if (typeof base !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?\/?$/i.test(base) || !key) {
      return '소복의 빅스비 연결 설정을 확인해 주세요.';
    }

    const requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    const payload = { action, requestId };
    if (action === 'feed') payload.amount = amount;
    const response = http.postUrl(base.replace(/\/$/, '') + '/v1/voice', payload, {
      headers: { Authorization: 'Bearer ' + key },
      passAsJson: true,
      format: 'json',
      returnHeaders: true,
      timeoutMs: 5000,
    });

    return response.status === 200 && response.parsed && typeof response.parsed.reply === 'string'
      ? response.parsed.reply
      : unknown;
  } catch (error) {
    return unknown;
  }
}
