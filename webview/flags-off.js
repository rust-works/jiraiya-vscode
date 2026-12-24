// Replaces Atlassian's feature-flag clients: every gate is off.
export const fg = () => false;
export const expValEqualsNoExposure = () => false;
export const isExperimentEnabled = () => false;
export default { fg };
