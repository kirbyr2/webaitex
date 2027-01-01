// Which model a conversation's next message goes to, and what it can take
// (the browser and the server).

export const findModel = (models, id) => (id ? models.find((m) => m.id === id) || models.find((m) => m.model === id) || null : null);

/** The model of a conversation: its own choice, else what the CLI uses there (native), else the CLI's default: { models, modelId, entry (null: not in the list) }. */
export function effectiveModel(agent, caps, settings, native) {
  const c = (caps && caps[agent]) || {};
  const models = c.models || [];
  const nd = c.nativeDefaults || {};
  const nat = settings.useDefaults ? {} : native || {};
  const modelId = settings.model || nat.model || nd.model || null;
  const entry = findModel(models, modelId) || (!settings.model && agent === 'claude' ? findModel(models, nd.model) : null);
  return { models, modelId, entry };
}

/** Whether that model can listen to recordings (update46); null: not known (its list isn't loaded). Claude takes none. */
export function canHear(agent, caps, settings, native) {
  if (agent === 'claude') return false;
  const { models, entry } = effectiveModel(agent, caps, settings || {}, native);
  if (entry) return !!entry.audio;
  return models.length ? false : null;
}
