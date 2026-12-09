import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { isPdfResponse, extractPdfContent } from '$lib/helpers/pdfExtractor.js';
import { extractMetadataFromHtml } from '$lib/server/metadataExtraction.js';
import { isHedgedocPage, extractHedgedocArticle } from '$lib/helpers/hedgedocExtractor.js';
import {
  parseHttpUrl,
  isBlockedHost,
  fetchGuardedRedirects,
  readCapped
} from '$lib/server/httpUrl.js';

const MAX_SIZE = 5 * 1024 * 1024; // 5MB
const FETCH_TIMEOUT = 10_000;

/** @type {import('@sveltejs/kit').RequestHandler} */
export async function GET({ url }) {
  const articleUrl = url.searchParams.get('url');
  const mode = url.searchParams.get('mode'); // 'metadata' for AMB/OG extraction; default = full Readability

  if (!articleUrl) {
    return Response.json({ success: false, error: 'Missing url parameter' }, { status: 400 });
  }

  const parsedUrl = parseHttpUrl(articleUrl);
  if (!parsedUrl) {
    return Response.json(
      { success: false, error: 'URL must be a valid http or https URL' },
      { status: 400 }
    );
  }

  if (await isBlockedHost(parsedUrl)) {
    return Response.json(
      { success: false, error: 'Private/local URLs are not allowed' },
      { status: 400 }
    );
  }

  // Covers the body read too, not just the headers: a slow-drip body must not
  // hold the request open past the timeout.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
  try {
    const response = await fetchGuardedRedirects(articleUrl, {
      signal: controller.signal,
      headers: {
        Accept: 'text/html, application/pdf',
        'User-Agent': 'Mozilla/5.0 (compatible; ReaderBot/1.0)'
      }
    });

    if (!response.ok) {
      return Response.json(
        { success: false, error: `Fetch failed with status ${response.status}` },
        { status: 502 }
      );
    }

    // Metadata mode + PDF: short-circuit. PDFs carry no AMB JSON-LD or Open
    // Graph (those live in HTML <head>), so there's nothing to extract here —
    // and the size cap below would otherwise reject any PDF >5MB before the
    // wizard could fall through to the AI-enrich path that knows how to
    // handle large PDFs.
    if (mode === 'metadata' && isPdfResponse(response.headers, articleUrl)) {
      return Response.json(
        { success: true, metadata: { source: 'none' } },
        { headers: { 'Cache-Control': 'public, max-age=3600' } }
      );
    }

    // `pdf: true` on a failure tells the bookmark page that the document is a
    // PDF it can still show in the inline viewer (which has its own 50MB proxy).
    const pdf = isPdfResponse(response.headers, articleUrl) ? { pdf: true } : {};

    const contentLength = parseInt(response.headers.get('content-length') || '0', 10);
    if (contentLength > MAX_SIZE) {
      return Response.json({ success: false, error: 'Content too large', ...pdf }, { status: 502 });
    }

    // PDF branch
    if (isPdfResponse(response.headers, articleUrl)) {
      const bytes = await readCapped(response, MAX_SIZE);
      if (!bytes) {
        return Response.json(
          { success: false, error: 'Content too large', pdf: true },
          { status: 502 }
        );
      }
      clearTimeout(timeout);

      const pdfArticle = await extractPdfContent(/** @type {ArrayBuffer} */ (bytes.buffer));

      if (!pdfArticle.textContent) {
        return Response.json(
          {
            success: false,
            error: 'Could not extract text from PDF (may be image-only)',
            pdf: true
          },
          { status: 422 }
        );
      }

      return Response.json(
        {
          success: true,
          article: {
            title: pdfArticle.title,
            content: pdfArticle.content,
            textContent: pdfArticle.textContent,
            byline: pdfArticle.byline,
            siteName: parsedUrl.hostname
          },
          pdf: true
        },
        {
          headers: {
            'Cache-Control': 'public, max-age=3600'
          }
        }
      );
    }

    // HTML branch
    const htmlBytes = await readCapped(response, MAX_SIZE);
    if (!htmlBytes) {
      return Response.json({ success: false, error: 'Content too large' }, { status: 502 });
    }
    clearTimeout(timeout);
    const html = new TextDecoder().decode(htmlBytes);

    // Metadata-only branch: skip Readability, extract AMB JSON-LD or Open Graph
    if (mode === 'metadata') {
      const metadata = extractMetadataFromHtml(html);
      return Response.json(
        { success: true, metadata },
        { headers: { 'Cache-Control': 'public, max-age=3600' } }
      );
    }

    const { document } = parseHTML(html);

    // HedgeDoc serves raw markdown as text inside #doc.markdown-body and
    // relies on client-side JS to render it. Detect that and render the
    // markdown ourselves before falling through to Readability.
    if (isHedgedocPage(document)) {
      const hedgedocArticle = extractHedgedocArticle(document, parsedUrl);
      if (hedgedocArticle) {
        return Response.json(
          { success: true, article: hedgedocArticle },
          { headers: { 'Cache-Control': 'public, max-age=3600' } }
        );
      }
    }

    // linkedom has no base URI, so Readability leaves relative links and
    // images as they are; shown inside this app they would point at this app.
    for (const [selector, attr] of [
      ['a[href]', 'href'],
      ['img[src]', 'src']
    ]) {
      for (const el of document.querySelectorAll(selector)) {
        const value = el.getAttribute(attr);
        if (!value || value.startsWith('#') || !URL.canParse(value, articleUrl)) continue;
        el.setAttribute(attr, new URL(value, articleUrl).href);
      }
    }

    const reader = new Readability(document);
    const article = reader.parse();

    if (!article) {
      return Response.json(
        { success: false, error: 'Could not extract article content' },
        { status: 422 }
      );
    }

    return Response.json(
      {
        success: true,
        article: {
          title: article.title,
          content: article.content,
          textContent: article.textContent,
          byline: article.byline,
          siteName: article.siteName
        }
      },
      {
        headers: {
          'Cache-Control': 'public, max-age=3600'
        }
      }
    );
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return Response.json({ success: false, error: 'Fetch timed out' }, { status: 504 });
    }
    return Response.json({ success: false, error: 'Failed to process article' }, { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}
