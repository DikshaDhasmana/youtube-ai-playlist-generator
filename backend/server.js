const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// DEBUG: Check if keys are loading
console.log('=== API KEY DEBUG ===');
console.log('Gemini Key exists:', !!process.env.GEMINI_API_KEY);
console.log('Gemini Key length:', process.env.GEMINI_API_KEY?.length || 0);
console.log('Gemini Key preview:', process.env.GEMINI_API_KEY?.substring(0, 10) + '...');
console.log('YouTube Key exists:', !!process.env.YOUTUBE_API_KEY);
console.log('====================');

const app = express();
const PORT = process.env.PORT || 3000;

// Helper function to safely extract text from Gemini API responses
function extractGeminiText(data) {
  try {
    if (data.candidates?.[0]?.content?.parts?.[0]?.text)
      return data.candidates[0].content.parts[0].text;
    if (data.candidates?.[0]?.content?.[0]?.text)
      return data.candidates[0].content[0].text;
    throw new Error('Gemini response text not found');
  } catch (err) {
    console.error('Failed to extract Gemini text:', JSON.stringify(data, null, 2));
    throw err;
  }
}

// Middleware
app.use(cors());
app.use(express.json());

// Rate limiting: 10 requests per 15 minutes per IP
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many requests, please try again later.' }
});

app.use('/api/', limiter);

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Main endpoint: Generate playlist
app.post('/api/generate-playlist', async (req, res) => {
  try {
    const { topics, playlistName } = req.body;

    if (!topics || !Array.isArray(topics) || topics.length === 0) {
      return res.status(400).json({ error: 'Topics are required' });
    }

    if (topics.length > 10) {
      return res.status(400).json({ error: 'Maximum 10 topics allowed' });
    }

    console.log(`[${new Date().toISOString()}] Generating playlist: ${playlistName || 'Untitled'}`);
    console.log(`Topics: ${topics.join(', ')}`);

    // Step 1: Generate search queries using Gemini
    const searchQueries = await generateSearchQueries(topics, playlistName);
    console.log(`Generated ${searchQueries.length} search queries`);

    // Step 2: Search YouTube for each topic
    const allVideos = [];
    for (const query of searchQueries) {
      const videos = await searchYouTube(query.searchQuery, query.topic);
      allVideos.push(...videos);
      // Small delay to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    console.log(`Found ${allVideos.length} total videos`);

    // Step 3: Curate best videos using Gemini
    const curatedVideos = await curateVideos(topics, allVideos, playlistName);
    console.log(`Curated ${curatedVideos.length} final videos`);

    res.json({
      success: true,
      playlist: {
        name: playlistName || 'Your Playlist',
        videos: curatedVideos,
        totalVideos: curatedVideos.length,
        topics: topics
      }
    });

  } catch (error) {
    console.error('Error:', error.message);
    res.status(500).json({ 
      error: 'Failed to generate playlist', 
      details: error.message 
    });
  }
});

// Function: Generate search queries using Gemini AI
async function generateSearchQueries(topics, playlistName) {
  const prompt = `You are a YouTube playlist curator. Given a list of topics for a playlist titled "${playlistName || 'Educational Playlist'}", generate optimized YouTube search queries.

Topics to cover:
${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}

For each topic, create a search query that will find the BEST educational YouTube videos. Consider:
- Using specific keywords that YouTubers use in titles
- Adding terms like "tutorial", "explained", "guide", "course", "complete" when appropriate
- Making queries specific enough to get quality results but not too narrow

Return ONLY a JSON array with this exact format:
[
  {"topic": "original topic 1", "searchQuery": "optimized search query 1"},
  {"topic": "original topic 2", "searchQuery": "optimized search query 2"}
]

Return ONLY the JSON array, no other text.`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1/models/gemini-2.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: prompt
          }]
        }],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 8192
        }
      })
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error('Gemini API error response:', errorText);
    throw new Error(`Gemini API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();

  console.log('Gemini API response structure:', JSON.stringify(data, null, 2));

  if (!data.candidates || !data.candidates[0] || !data.candidates[0].content) {
    console.error('Unexpected Gemini response:', JSON.stringify(data));
    throw new Error('Invalid response from Gemini API');
  }

  const content = extractGeminiText(data);

  // Extract JSON from response (remove markdown code blocks if present)
  let cleanedContent = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  const jsonMatch = cleanedContent.match(/\[[\s\S]*\]/);
  
  if (!jsonMatch) {
    console.error('Failed to parse AI response:', content);
    throw new Error('Failed to parse search queries from AI');
  }

  return JSON.parse(jsonMatch[0]);
}

// Function: Search YouTube
async function searchYouTube(query, topic) {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&q=${encodeURIComponent(query)}&type=video&maxResults=5&key=${process.env.YOUTUBE_API_KEY}`;

  const response = await fetch(url);

  if (!response.ok) {
    const errorText = await response.text();
    console.error('YouTube API error:', errorText);
    throw new Error(`YouTube API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();

  if (!data.items || data.items.length === 0) {
    console.warn(`No videos found for query: ${query}`);
    return [];
  }

  return data.items.map(item => ({
    videoId: item.id.videoId,
    title: item.snippet.title,
    channel: item.snippet.channelTitle,
    description: item.snippet.description,
    thumbnail: item.snippet.thumbnails.medium.url,
    topic: topic,
    url: `https://www.youtube.com/watch?v=${item.id.videoId}`
  }));
}

// Function: Curate videos using Gemini AI
async function curateVideos(topics, videos, playlistName) {
  const prompt = `You are curating a YouTube playlist titled "${playlistName || 'Educational Playlist'}".

Topics that need to be covered:
${topics.map((t, i) => `${i + 1}. ${t}`).join('\n')}

Available videos:
${videos.map((v, i) => `
${i + 1}. [${v.topic}] "${v.title}" by ${v.channel}
   Description: ${v.description.substring(0, 150)}...
   Video ID: ${v.videoId}
`).join('\n')}

Task: Select the BEST videos to create a comprehensive playlist that covers all topics.

Guidelines:
- Select 1-3 videos per topic (aim for quality over quantity)
- Prefer videos from reputable channels with clear, descriptive titles
- Ensure good coverage of all topics
- Avoid duplicate content
- Order videos logically (beginner to advanced when applicable)

Return ONLY a JSON array of selected video IDs in the order they should appear:
["videoId1", "videoId2", "videoId3"]

Return ONLY the JSON array, no other text.`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1/models/gemini-2.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: prompt
          }]
        }],
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 8192
        }
      })
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error('Gemini API error response:', errorText);
    throw new Error(`Gemini API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  
  if (!data.candidates || !data.candidates[0] || !data.candidates[0].content) {
    console.error('Unexpected Gemini response:', JSON.stringify(data));
    throw new Error('Invalid response from Gemini API');
  }

  const content = extractGeminiText(data);

  // Extract JSON from response (remove markdown code blocks if present)
  let cleanedContent = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  const jsonMatch = cleanedContent.match(/\[[\s\S]*\]/);

  if (!jsonMatch) {
    console.error('Failed to parse AI response:', content);
    console.error('Cleaned content:', cleanedContent);
    throw new Error('Failed to parse curation from AI');
  }

  const selectedIds = JSON.parse(jsonMatch[0]);

  // Map selected IDs back to full video objects in order
  return selectedIds.map(id => videos.find(v => v.videoId === id)).filter(v => v);
}

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`🏥 Health check: http://localhost:${PORT}/health`);
  console.log(`📡 API endpoint: http://localhost:${PORT}/api/generate-playlist`);
});