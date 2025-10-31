// Load saved server URL
document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get(['serverUrl'], (result) => {
    if (result.serverUrl) {
      document.getElementById('serverUrl').value = result.serverUrl;
    }
  });
});

// Save server URL on input
document.getElementById('serverUrl').addEventListener('change', (e) => {
  chrome.storage.local.set({ serverUrl: e.target.value });
});

let generatedVideos = [];

document.getElementById('generateBtn').addEventListener('click', async () => {
  const serverUrl = document.getElementById('serverUrl').value.trim();
  const playlistName = document.getElementById('playlistName').value.trim();
  const topicsText = document.getElementById('topics').value.trim();

  if (!serverUrl) {
    showStatus('Please enter the backend server URL', 'error');
    return;
  }

  if (!topicsText) {
    showStatus('Please enter at least one topic', 'error');
    return;
  }

  const topics = topicsText.split(/[,\n]/).map(t => t.trim()).filter(t => t);
  if (topics.length === 0) {
    showStatus('Please enter valid topics', 'error');
    return;
  }

  const btn = document.getElementById('generateBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Generating playlist...';

  try {
    showStatus('🤖 AI is analyzing topics and finding best videos...', 'loading');

    // Call the backend API
    const response = await fetch(`${serverUrl}/api/generate-playlist`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        topics: topics,
        playlistName: playlistName
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
      throw new Error(errorData.error || `Server error: ${response.status}`);
    }

    const data = await response.json();

    if (!data.success) {
      throw new Error(data.error || 'Failed to generate playlist');
    }

    generatedVideos = data.playlist.videos;
    displayResults(generatedVideos, data.playlist.name);

    showStatus(`✅ Successfully created playlist with ${generatedVideos.length} videos!`, 'success');

  } catch (error) {
    console.error('Error:', error);
    showStatus(`❌ Error: ${error.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '🚀 Generate Playlist';
  }
});





// 💡 UI Helpers
function displayResults(videos, playlistName) {
  const results = document.getElementById('results');
  const videoList = document.getElementById('videoList');
  const videoCount = document.getElementById('videoCount');
  const resultTitle = document.getElementById('resultTitle');

  resultTitle.textContent = playlistName;
  videoCount.textContent = `${videos.length} video${videos.length !== 1 ? 's' : ''}`;

  videoList.innerHTML = videos.map(video => `
    <div class="video-item" onclick="window.open('${video.url}', '_blank')">
      <div class="video-topic">${video.topic}</div>
      <div class="video-title">${video.title}</div>
      <div class="video-channel">📺 ${video.channel}</div>
    </div>
  `).join('');

  results.classList.add('show');
}

document.getElementById('exportBtn').addEventListener('click', () => {
  const playlistName = document.getElementById('playlistName').value.trim() || 'My Playlist';
  const text = `${playlistName}\n${'='.repeat(playlistName.length)}\n\n` +
    generatedVideos.map((v, i) => 
      `${i + 1}. [${v.topic}] ${v.title}\n   Channel: ${v.channel}\n   URL: ${v.url}\n`
    ).join('\n');

  navigator.clipboard.writeText(text).then(() => {
    showStatus('📋 Playlist copied to clipboard!', 'success');
    setTimeout(() => {
      document.getElementById('status').classList.remove('show');
    }, 2000);
  });
});

document.getElementById('openAllBtn').addEventListener('click', () => {
  generatedVideos.forEach(video => {
    window.open(video.url, '_blank');
  });
});

function showStatus(message, type) {
  const status = document.getElementById('status');
  status.textContent = message;
  status.className = `status ${type} show`;
}
