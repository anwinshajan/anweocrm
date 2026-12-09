// ============================================================
// ANWEO CRM — Lead Scraper Engine
// Multi-source lead discovery (Web Search, Google Places, URL Extractor)
// ============================================================

import * as cheerio from 'cheerio';
import { getLeads, createLead } from '@/lib/data/leads';
import { addActivity, getSettings } from '@/lib/data';
import type { Lead } from '@/lib/types';

export interface ScrapeOptions {
  query?: string;
  location?: string;
  category?: string;
  target_url?: string;
  limit?: number;
  source?: string;
  added_by?: string;
  website_filter?: 'all' | 'without_website' | 'with_website';
}

export interface ScrapedBusiness {
  business_name: string;
  phone: string;
  whatsapp_number?: string;
  category?: string;
  address?: string;
  city?: string;
  website?: string;
  google_maps_url?: string;
  rating?: string;
  review_count?: string;
  instagram?: string;
  facebook?: string;
  email?: string;
  notes?: string;
}

export interface ScrapeResult {
  success: boolean;
  totalFound: number;
  createdCount: number;
  duplicateCount: number;
  leads: Lead[];
  message: string;
}

function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('91') && digits.length === 12) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

/**
 * Fetch HTML search snippet contents using DuckDuckGo HTML / Web fetch (POST + GET fallback)
 */
async function fetchWebSearchSnippet(searchTerm: string): Promise<string> {
  const textBlocks: string[] = [];

  // Try DuckDuckGo POST form request (most reliable for server-side HTML scraping)
  try {
    const postRes = await fetch('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Origin': 'https://html.duckduckgo.com',
        'Referer': 'https://html.duckduckgo.com/'
      },
      body: new URLSearchParams({ q: searchTerm, b: '', kl: 'us-en' }).toString()
    });

    if (postRes.ok) {
      const html = await postRes.text();
      const $ = cheerio.load(html);
      $('.result').each((_, el) => {
        const title = $(el).find('.result__title').text().trim();
        const snippet = $(el).find('.result__snippet').text().trim();
        const link = $(el).find('.result__url').text().trim() || $(el).find('a.result__url').attr('href') || '';
        if (title) {
          textBlocks.push(`Title: ${title}\nSnippet: ${snippet}\nURL: ${link}`);
        }
      });
    }
  } catch (error) {
    console.error('[Scraper] DuckDuckGo POST fetch error:', error);
  }

  // Fallback GET request if POST returned empty
  if (textBlocks.length === 0) {
    try {
      const getUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(searchTerm)}`;
      const getRes = await fetch(getUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5'
        }
      });
      if (getRes.ok) {
        const html = await getRes.text();
        const $ = cheerio.load(html);
        $('.result').each((_, el) => {
          const title = $(el).find('.result__title').text().trim();
          const snippet = $(el).find('.result__snippet').text().trim();
          const link = $(el).find('.result__url').text().trim() || $(el).find('a.result__url').attr('href') || '';
          if (title) {
            textBlocks.push(`Title: ${title}\nSnippet: ${snippet}\nURL: ${link}`);
          }
        });
      }
    } catch (err) {
      console.error('[Scraper] DuckDuckGo GET fallback error:', err);
    }
  }

  return textBlocks.join('\n---\n');
}

/**
 * Fetch text content directly from a target URL page
 */
async function fetchPageContent(targetUrl: string): Promise<{ title: string; content: string; url: string }> {
  try {
    const fullUrl = targetUrl.startsWith('http') ? targetUrl : `https://${targetUrl}`;
    const res = await fetch(fullUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      }
    });
    if (!res.ok) return { title: '', content: '', url: fullUrl };
    const html = await res.text();
    const $ = cheerio.load(html);

    // Remove script/style tags
    $('script, style, noscript, svg, nav, footer').remove();

    const title = $('title').text().trim() || $('h1').first().text().trim();
    const bodyText = $('body').text().replace(/\s+/g, ' ').slice(0, 6000);

    return { title, content: bodyText, url: fullUrl };
  } catch (err) {
    console.error('[Scraper] Page fetch error:', err);
    return { title: '', content: '', url: targetUrl };
  }
}

/**
 * Google Places API search with Place Details fetch for phone/website enrichment
 */
async function fetchGooglePlaces(query: string, apiKey: string, limit: number): Promise<ScrapedBusiness[]> {
  try {
    const searchUrl = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(query)}&key=${apiKey}`;
    const res = await fetch(searchUrl);
    if (!res.ok) return [];
    const data = await res.json();
    if (!data.results || !Array.isArray(data.results)) return [];

    const rawPlaces = data.results.slice(0, limit);
    const enrichedResults: ScrapedBusiness[] = [];

    for (const place of rawPlaces) {
      let phone = place.formatted_phone_number || '';
      let website = place.website || '';
      let address = place.formatted_address || '';

      // Enrich with Place Details if place_id exists
      if (place.place_id) {
        try {
          const detailUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${place.place_id}&fields=name,formatted_phone_number,international_phone_number,website,formatted_address,rating,user_ratings_total,types,url&key=${apiKey}`;
          const detailRes = await fetch(detailUrl);
          if (detailRes.ok) {
            const detailData = await detailRes.json();
            if (detailData.result) {
              const d = detailData.result;
              phone = d.formatted_phone_number || d.international_phone_number || phone;
              website = d.website || website;
              address = d.formatted_address || address;
            }
          }
        } catch {
          // ignore detail fetch error
        }
      }

      enrichedResults.push({
        business_name: place.name || '',
        phone,
        address,
        website,
        city: extractCityFromAddress(address),
        rating: place.rating ? String(place.rating) : '',
        review_count: place.user_ratings_total ? String(place.user_ratings_total) : '',
        google_maps_url: place.place_id ? `https://www.google.com/maps/place/?q=place_id:${place.place_id}` : '',
        category: place.types ? place.types[0]?.replace(/_/g, ' ') : ''
      });
    }

    return enrichedResults;
  } catch (err) {
    console.error('[Scraper] Google Places API error:', err);
    return [];
  }
}

function extractCityFromAddress(address?: string): string {
  if (!address) return '';
  const parts = address.split(',').map(p => p.trim());
  if (parts.length >= 2) {
    return parts[parts.length - 2] || parts[0];
  }
  return parts[0] || '';
}

/**
 * Direct non-AI HTML RegEx / Cheerio extractor fallback
 */
function extractHeuristicLeads(rawText: string, searchContext: string): ScrapedBusiness[] {
  const businesses: ScrapedBusiness[] = [];
  if (!rawText) return businesses;

  const lines = rawText.split('\n---').map(l => l.trim()).filter(Boolean);

  const phoneRegex = /(?:\+?\d{1,3}[\s-]?)?\(?\d{2,5}\)?[\s-]?\d{3,5}[\s-]?\d{3,5}/g;
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

  for (const block of lines) {
    const titleMatch = block.match(/Title:\s*(.+)/i);
    const snippetMatch = block.match(/Snippet:\s*(.+)/i);
    const urlMatch = block.match(/URL:\s*(.+)/i);

    const title = titleMatch ? titleMatch[1].trim() : '';
    const snippet = snippetMatch ? snippetMatch[1].trim() : '';
    const url = urlMatch ? urlMatch[1].trim() : '';

    if (!title) continue;

    // Filter out generic search pages or aggregator titles
    if (/top 10|best|list of|directory|yellow pages|wikipedia/i.test(title)) continue;

    const phones = (snippet.match(phoneRegex) || []).filter(p => p.replace(/\D/g, '').length >= 7);
    const emails = snippet.match(emailRegex) || [];

    businesses.push({
      business_name: title.replace(/[-|].*$/, '').trim(),
      phone: phones[0] || '',
      email: emails[0] || '',
      website: url.startsWith('http') ? url : (url ? `https://${url}` : ''),
      notes: snippet
    });
  }

  return businesses;
}

/**
 * Use AI to parse raw scraped search text into structured business leads,
 * supporting Gemini Google Search grounding when available.
 */
async function parseWithAI(
  rawText: string, 
  searchContext: string, 
  limit: number,
  websiteFilter: 'all' | 'without_website' | 'with_website' = 'all'
): Promise<ScrapedBusiness[]> {
  const settings = await getSettings();
  const openAiKey = settings['OPENAI_API_KEY'] || process.env.OPENAI_API_KEY;
  const baseUrl = settings['OPENAI_BASE_URL'] || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = settings['AI_MODEL'] || process.env.AI_MODEL || 'gpt-4o-mini';
  const geminiKey = process.env.GEMINI_API_KEY || settings['GEMINI_API_KEY'];

  const prompt = `You are a lead generation scraping assistant for Anweo CRM.
Target Search Query Context: "${searchContext}"

Below is raw text scraped from search engines / web listings:
=== RAW SCRAPED DATA ===
${rawText ? rawText.slice(0, 6000) : 'No raw snippet provided. Use your knowledge and live search to find real businesses for this query.'}
=== END RAW DATA ===

Extract or find up to ${limit} distinct real existing businesses matching "${searchContext}" with complete contact information (Name, Phone number, City, Category, Address, Website, Email, Instagram, Facebook, Google Maps URL).

Return ONLY a valid JSON array of objects with this schema (no markdown, no conversation):
[
  {
    "business_name": "string (Required)",
    "phone": "string (Phone number with country code if available)",
    "city": "string",
    "category": "string",
    "address": "string",
    "website": "string",
    "email": "string",
    "instagram": "string",
    "facebook": "string",
    "google_maps_url": "string"
  }
]`;

  try {
    let resultText = '';

    // 1. Try OpenAI if key exists
    if (openAiKey && openAiKey.trim().length > 0) {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${openAiKey}`
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2
        })
      });
      if (res.ok) {
        const data = await res.json();
        resultText = data.choices?.[0]?.message?.content || '';
      }
    }

    // 2. Try Gemini (with optional Google Search Grounding) if OpenAI not used or empty
    if (!resultText && geminiKey) {
      const { GoogleGenAI } = await import('@google/genai');
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const activeModel = (model && model.includes('gemini')) ? model : 'gemini-2.5-flash';

      try {
        const res = await ai.models.generateContent({
          model: activeModel,
          contents: prompt,
          config: { tools: [{ googleSearch: {} }] }
        });
        resultText = res.text || '';
      } catch (geminiErr) {
        console.error('[Scraper] Gemini Search Grounding failed, trying without search tools:', geminiErr);
        const res = await ai.models.generateContent({
          model: activeModel,
          contents: prompt
        });
        resultText = res.text || '';
      }
    }

    // Parse JSON safely
    if (resultText) {
      const cleaned = resultText.replace(/```json/gi, '').replace(/```/g, '').trim();
      const matchArray = cleaned.match(/\[\s*\{[\s\S]*\}\s*\]/);
      if (matchArray) {
        const parsed = JSON.parse(matchArray[0]);
        if (Array.isArray(parsed)) return parsed;
      }

      const matchObject = cleaned.match(/\{[\s\S]*\}/);
      if (matchObject) {
        const parsedObj = JSON.parse(matchObject[0]);
        const list = parsedObj.leads || parsedObj.businesses || parsedObj.results;
        if (Array.isArray(list)) return list;
      }
    }
  } catch (err) {
    console.error('[Scraper] AI parsing error:', err);
  }

  // 3. Fallback to Heuristic Regex extraction if AI failed or keys missing
  if (rawText) {
    console.log('[Scraper] AI parsing yielded 0 results. Running heuristic regex fallback parsing...');
    return extractHeuristicLeads(rawText, searchContext);
  }

  return [];
}

/**
 * Main execution method to perform lead scraping and persistence into CRM
 */
export async function runLeadScraper(options: ScrapeOptions): Promise<ScrapeResult> {
  const {
    query = '',
    location = '',
    category = '',
    target_url = '',
    limit = 5,
    source = 'Web Scraper',
    added_by = 'SYSTEM_SCRAPER',
    website_filter = 'all'
  } = options;

  const targetLimit = Math.min(Math.max(limit, 1), 20);
  let scrapedResults: ScrapedBusiness[] = [];

  const settings = await getSettings();
  const googlePlacesApiKey = process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY || settings['GOOGLE_PLACES_API_KEY'];

  const searchKeyword = [category, query, location, website_filter === 'without_website' ? 'no website' : ''].filter(Boolean).join(' ');

  // Strategy 1: Target URL provided
  if (target_url && target_url.trim().length > 0) {
    console.log(`[Scraper] Extracting leads from URL: ${target_url}`);
    const pageData = await fetchPageContent(target_url);
    if (pageData.content) {
      const extracted = await parseWithAI(pageData.content, `Direct URL: ${target_url}`, targetLimit, website_filter);
      scrapedResults.push(...extracted);
    }
  }

  // Strategy 2: Google Places API if key available & results needed
  if (scrapedResults.length < targetLimit && googlePlacesApiKey && searchKeyword) {
    console.log(`[Scraper] Searching Google Places API for: ${searchKeyword}`);
    const places = await fetchGooglePlaces(searchKeyword, googlePlacesApiKey, targetLimit * 2);
    scrapedResults.push(...places);
  }

  // Strategy 3: Multi-source Live Web Search + Cheerio + AI Parsing (or Gemini Google Search)
  if (scrapedResults.length < targetLimit && searchKeyword) {
    console.log(`[Scraper] Executing live web search scrape for: ${searchKeyword}`);
    const webText = await fetchWebSearchSnippet(searchKeyword);
    const parsedWeb = await parseWithAI(webText, searchKeyword, targetLimit * 2 - scrapedResults.length, website_filter);
    scrapedResults.push(...parsedWeb);
  }

  // Apply Website Filter Condition
  if (website_filter === 'without_website') {
    scrapedResults = scrapedResults.filter(b => {
      if (!b.website || b.website.trim() === '') return true;
      const w = b.website.toLowerCase();
      return w.includes('facebook.com') || w.includes('instagram.com') || w.includes('google.com') || w.includes('justdial');
    });
  } else if (website_filter === 'with_website') {
    scrapedResults = scrapedResults.filter(b => {
      if (!b.website || b.website.trim() === '') return false;
      const w = b.website.toLowerCase();
      return !w.includes('facebook.com') && !w.includes('instagram.com') && !w.includes('google.com');
    });
  }

  // Deduplication & Fallback formatting
  const existingLeads = await getLeads();
  const existingPhoneSet = new Set(
    existingLeads.map(l => normalizePhone(l.phone)).filter(Boolean)
  );
  const existingNameCitySet = new Set(
    existingLeads.map(l => `${l.business_name.toLowerCase().trim()}_${l.city.toLowerCase().trim()}`)
  );

  const createdLeads: Lead[] = [];
  let duplicateCount = 0;

  for (const item of scrapedResults) {
    if (!item.business_name || item.business_name.trim().length < 2) continue;

    const normPhone = normalizePhone(item.phone || '');
    const nameCityKey = `${item.business_name.toLowerCase().trim()}_${(item.city || location).toLowerCase().trim()}`;

    // Check duplicate
    if ((normPhone && existingPhoneSet.has(normPhone)) || existingNameCitySet.has(nameCityKey)) {
      duplicateCount++;
      continue;
    }

    const leadData: Partial<Lead> = {
      business_name: item.business_name.trim(),
      category: item.category || category || 'General',
      phone: item.phone || item.whatsapp_number || '',
      whatsapp_number: item.whatsapp_number || item.phone || '',
      address: item.address || '',
      city: item.city || location || 'Unknown',
      website: item.website || '',
      google_maps_url: item.google_maps_url || '',
      rating: item.rating || '',
      review_count: item.review_count || '',
      instagram: item.instagram || '',
      facebook: item.facebook || '',
      source: source || 'Web Scraper',
      status: 'New',
      priority: 'medium',
      tags: `Scraped, ${category || query || 'Web'}`,
      added_by: added_by,
      created_at: new Date().toISOString()
    };

    try {
      const created = await createLead(leadData as any);
      createdLeads.push(created);

      // Add to set to prevent duplicates in same run
      if (normPhone) existingPhoneSet.add(normPhone);
      existingNameCitySet.add(nameCityKey);

      await addActivity({
        lead_id: created.id,
        user_id: added_by,
        type: 'note',
        content: `Lead automatically scraped & added via ${source} (Query: "${searchKeyword || target_url}")`
      });
    } catch (err) {
      console.error('[Scraper] Failed to save scraped lead:', err);
    }
  }

  let message = '';
  if (createdLeads.length > 0) {
    message = `Successfully scraped ${createdLeads.length} new verified business lead(s) for "${searchKeyword || target_url}". (${duplicateCount} duplicate(s) skipped).`;
  } else if (scrapedResults.length > 0 && duplicateCount > 0) {
    message = `Scraping completed. Found ${scrapedResults.length} result(s), but all ${duplicateCount} duplicate(s) were already in your CRM.`;
  } else if (scrapedResults.length === 0) {
    const hasAiKey = !!(process.env.GEMINI_API_KEY || settings['GEMINI_API_KEY'] || process.env.OPENAI_API_KEY || settings['OPENAI_API_KEY']);
    if (!hasAiKey) {
      message = `No leads found. Note: No AI API Key (GEMINI_API_KEY or OPENAI_API_KEY) is configured in Settings or .env. Please configure an API key to enable AI-powered lead extraction and search grounding.`;
    } else {
      message = `No business leads could be extracted for "${searchKeyword || target_url}". Try broadening your search query or location.`;
    }
  }

  return {
    success: true,
    totalFound: scrapedResults.length,
    createdCount: createdLeads.length,
    duplicateCount,
    leads: createdLeads,
    message
  };
}

