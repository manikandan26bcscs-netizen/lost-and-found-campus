export async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
  });
  const result = response.status === 204 ? null : await response.json();
  return { response, result };
}
