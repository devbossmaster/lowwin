export const TUTORIAL_VIDEO_LIMIT = 8 * 1024 * 1024;
export const TUTORIAL_VIDEO_TYPE = 'video/mp4';
export const DEFAULT_TUTORIAL_VIDEO_PATH = '/videos/how-to-play.mp4';
export const tutorialVideoId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const tutorialVideoPath = (id:string) => '/api/tutorial-video/' + id;
