## Live Demo
https://opportunityradar-lemon.vercel.app/

# Opportunity Radar

Opportunity Radar helps Indian college students find **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data.

## Setup (4 Steps)

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Add API keys to `.env.local`**
   Copy `.env.example` to `.env.local` and fill in your keys:
   ```env
   TINYFISH_API_KEY="your-tinyfish-api-key"
   GEMINI_API_KEY="your-gemini-api-key"
   GEMINI_MODEL="gemini-3.5-flash-lite"
   ```

3. **Test trusted sources**
   ```bash
   npm run test:sources
   ```

4. **Start the development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

## Adding or Removing Sources

All 20 trusted sources are configured in [`config/sources.ts`](./config/sources.ts). Each entry has:
- `name`: Display name
- `url`: Listing page URL
- `domain`: Domain used for TinyFish Search filtering
- `category`: One of `Internships`, `Hackathons`, `Competitions`, `Scholarships`, `Fellowships`, `Open Source`
- `jsHeavy` (optional): Marks client-rendered sites

> **Note:** Sources marked `jsHeavy: true` (such as Hack2skill, DoraHacks, Unstop, Kaggle, Buddy4Study) may return thin text with the TinyFish Fetch API and are candidates for the TinyFish Agent API in a future version.
