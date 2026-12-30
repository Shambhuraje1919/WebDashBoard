/** Her caption is typing until this time (performance.now ms): the orb ring waves as if she is talking. */
export const caption = { until: 0 };
export const captionTalking = (t = performance.now()) => t < caption.until;
