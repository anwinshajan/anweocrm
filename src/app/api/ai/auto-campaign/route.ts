import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { runLeadScraper } from '@/lib/scraper';
import { generatePitch, generateResearch } from '@/lib/ai';
import { getLeads, updateLead } from '@/lib/data/leads';
import { addActivity, getSettings } from '@/lib/data';

export async function POST(req: Request) {
  try {
    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const { 
      query = '', 
      location = '', 
      category = '', 
      target_url = '', 
      limit = 5, 
      website_filter = 'all',
      auto_dm = true
    } = body;

    if (!query.trim() && !target_url.trim()) {
      return NextResponse.json({ error: 'Please provide a business query or target URL.' }, { status: 400 });
    }

    // 1. Execute Lead Scraper
    console.log(`[Auto-Campaign] Starting lead scraper for query: "${query}" location: "${location}"...`);
    const scrapeResult = await runLeadScraper({
      query: query.trim(),
      location: location.trim(),
      category: category.trim(),
      target_url: target_url.trim(),
      limit: Number(limit) || 5,
      website_filter: website_filter || 'all',
      source: 'Auto-Campaign Scraper',
      added_by: session.id
    });

    const newLeads = scrapeResult.leads || [];
    const dmSummary: Array<{ id: string; business_name: string; phone: string; pitch?: string; status: string }> = [];

    // 2. Process AI Pitch Generation for each newly scraped lead
    for (const lead of newLeads) {
      try {
        let pitchText = '';
        try {
          // Attempt AI research & pitch generation
          const research = await generateResearch(lead);
          const pitchData = await generatePitch(lead, research, 's1', 'english');
          pitchText = pitchData.message_text;
        } catch {
          // Fallback pitch template
          pitchText = `Hi ${lead.business_name},\n\nI noticed your business in ${lead.city || 'your area'}! We help businesses like yours scale leads and automate WhatsApp customer communication with Anweo CRM.\n\nWould you be open to a quick 2-minute demo?`;
        }

        // Record pitch in activity log
        await addActivity({
          lead_id: lead.id,
          user_id: session.id,
          type: 'pitch_generated',
          content: `Auto-Campaign generated WhatsApp cold DM pitch:\n"${pitchText}"`
        });

        // Ensure status is set to 'New' so the WhatsApp Worker picks it up for instant DM dispatch
        if (auto_dm) {
          await updateLeadLeadStatus(lead.id, 'New');
        }

        dmSummary.push({
          id: lead.id,
          business_name: lead.business_name,
          phone: lead.phone || lead.whatsapp_number,
          pitch: pitchText,
          status: auto_dm ? 'Queued for WhatsApp Worker DM' : 'Pitched & Prepared'
        });

      } catch (err: any) {
        console.error(`[Auto-Campaign] Failed to prepare pitch for lead ${lead.id}:`, err);
        dmSummary.push({
          id: lead.id,
          business_name: lead.business_name,
          phone: lead.phone,
          status: 'Created (Pitch Error)'
        });
      }
    }

    return NextResponse.json({
      success: true,
      scrapedCount: scrapeResult.createdCount,
      totalFound: scrapeResult.totalFound,
      duplicateCount: scrapeResult.duplicateCount,
      leads: newLeads,
      dmSummary,
      message: scrapeResult.createdCount > 0 
        ? `🚀 Auto-Campaign Triggered! Scraped ${scrapeResult.createdCount} new lead(s) and queued personalized WhatsApp DMs.`
        : scrapeResult.message
    });

  } catch (error: any) {
    console.error('[Auto-Campaign Error]:', error);
    return NextResponse.json({ error: error.message || 'Auto-campaign execution failed.' }, { status: 500 });
  }
}

async function updateLeadLeadStatus(id: string, status: string) {
  try {
    await updateLead(id, { status: status as any });
  } catch (e) {
    console.error(`Failed to update status for ${id}`, e);
  }
}
