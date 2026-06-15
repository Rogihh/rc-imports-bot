import { setTimeout as sleep } from 'node:timers/promises';
import { config } from './config.js';

const API_BASE = 'https://api.cashinpaybr.com/api/v1';
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

async function request(path, options = {}, retries = 2) {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${config.cashinpayApiKey}`,
          'Content-Type': 'application/json',
          ...(options.headers ?? {}),
        },
      });

      const text = await response.text();
      let body;
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        body = {
          success: false,
          error: { message: text || 'Resposta inválida da CashinPay.' },
        };
      }

      if (!response.ok || body.success === false) {
        const error = new Error(body?.error?.message ?? `Erro HTTP ${response.status}`);
        error.status = response.status;
        error.code = body?.error?.code;
        throw error;
      }

      return body;
    } catch (error) {
      lastError = error;
      const retryable =
        error?.name === 'AbortError' || RETRYABLE_STATUS.has(Number(error?.status));

      if (!retryable || attempt === retries) throw error;
      await sleep(700 * 2 ** attempt);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError;
}

export async function getPixTransaction(id) {
  return request(`/transactions/${encodeURIComponent(id)}`, { method: 'GET' });
}

export async function createPixTransaction({ id, amount, customer, description }) {
  try {
    return await request('/transactions', {
      method: 'POST',
      body: JSON.stringify({
        amount,
        transaction_id: id,
        customer,
        description,
      }),
    });
  } catch (error) {
    // Se a primeira tentativa criou a cobrança, mas a resposta se perdeu,
    // o retry pode retornar conflito. Nesse caso, consultamos o mesmo ID.
    if (Number(error?.status) === 409) return getPixTransaction(id);
    throw error;
  }
}
