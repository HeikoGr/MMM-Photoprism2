/*
 * PhotoPrism album listing: paged, with a timeout per request and a format
 * check. Failures are thrown as Errors carrying the helper's error codes
 * (FETCH_FAILED, INVALID_RESPONSE, INVALID_FORMAT).
 */

// Album listing is paged. With `merged` the server counts files, not photos: a
// page with fewer than PAGE_SIZE files is the last one (see isLastPage).
const PAGE_SIZE = 1000;
// Upper bound so a server that ignores `offset` cannot loop us forever.
const MAX_PAGES = 100;
// A server that never answers must not block the instance forever.
const FETCH_TIMEOUT_MS = 30 * 1000;

const SILENT_LOGGER = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} });

function codedError(code, message, extra = {}) {
  return Object.assign(new Error(message), { code, ...extra });
}

/**
 * Keep only what selection, display and logging use: the API sends about 60
 * fields per photo, and a large album is held in memory for albumIndexTtl.
 *
 * @param {object} photo - Photo record from the API
 * @returns {object} The same photo with only the fields the module reads
 */
function slimPhoto(photo) {
  const file = Array.isArray(photo?.Files) ? photo.Files[0] : null;
  return {
    UID: photo?.UID,
    ID: photo?.ID,
    FileUID: photo?.FileUID,
    FileName: photo?.FileName,
    Title: photo?.Title,
    PlaceLabel: photo?.PlaceLabel,
    TakenAt: photo?.TakenAt,
    Files: file ? [{ Hash: file.Hash }] : [],
  };
}

function withQuery(url, params) {
  const query = new URLSearchParams(params).toString();
  return url + (query ? `?${query}` : "");
}

/**
 * Fetch one page of the album listing.
 *
 * @param {object} config - { apiUrl, apiKey, albumId }
 * @param {number} offset - Index of the first file on this page
 * @param {object} logger - { debug, info, warn, error }
 * @returns {Promise<{photos: Array, isLastPage: boolean, tokens: object}>} The page
 */
async function fetchAlbumPage(config, offset, logger) {
  const url = `${config.apiUrl}/api/v1/photos`;
  const params = {
    count: PAGE_SIZE,
    offset,
    s: config.albumId,
    merged: true,
    order: "oldest",
  };

  logger.debug("Fetching album listing", { url, params });

  let response;
  try {
    response = await fetch(withQuery(url, params), {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    logger.error("Error fetching album", error.message);
    throw codedError("FETCH_FAILED", error.message);
  }

  if (!response.ok) {
    // Release the connection: undici keeps it until the body is read or cancelled.
    await response.body?.cancel();
    logger.warn("Invalid response", { status: response.status });
    throw codedError("INVALID_RESPONSE", "Invalid response from server", {
      status: response.status,
    });
  }

  let data;
  try {
    data = await response.json();
  } catch {
    // e.g. an HTML login page served with status 200
    data = null;
  }

  if (!Array.isArray(data)) {
    logger.warn("Invalid response format");
    throw codedError("INVALID_FORMAT", "Invalid response format from server");
  }

  // Photos with several files (RAW + JPEG, live photos) are merged into one entry,
  // so a full page can hold far fewer photos than files. X-Count has the files.
  const fileCount = Number.parseInt(response.headers.get("x-count"), 10);

  return {
    isLastPage: (Number.isNaN(fileCount) ? data.length : fileCount) < PAGE_SIZE,
    photos: data.filter((photo) => photo && typeof photo === "object").map(slimPhoto),
    tokens: {
      download: response.headers.get("x-download-token"),
      preview: response.headers.get("x-preview-token"),
    },
  };
}

/**
 * Fetch the complete album listing.
 *
 * @param {object} config - { apiUrl, apiKey, albumId }
 * @param {object} [options] - { logger: { debug, info, warn, error } }
 * @returns {Promise<{photos: Array, tokens: object|null}>} All photos and the session tokens
 */
async function fetchAlbumListing(config, options = {}) {
  const logger = options.logger || SILENT_LOGGER;
  const photos = [];
  const seen = new Set();
  let tokens = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchAlbumPage(config, page * PAGE_SIZE, logger);
    // Tokens are per session, the first page's are as good as any.
    tokens ??= result.tokens;
    for (const photo of result.photos) {
      // A photo whose files lie on both sides of a page border is listed twice.
      if (photo.UID && seen.has(photo.UID)) {
        continue;
      }
      seen.add(photo.UID);
      photos.push(photo);
    }
    if (result.isLastPage) {
      break;
    }

    if (page === MAX_PAGES - 1) {
      logger.warn(`Album listing stopped after ${photos.length} images`);
    }
  }

  return { photos, tokens };
}

module.exports = {
  SILENT_LOGGER,
  codedError,
  fetchAlbumListing,
};
