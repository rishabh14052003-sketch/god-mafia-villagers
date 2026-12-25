# Lampwick Harbor · Mafia & Villagers

Play Mafia with friends or join two computer players for a solo match in a harbor village. At night, the Mafia choose a victim. During the day, the surviving players vote on who they suspect.

## Game Rules

### Roles
- **Mafia** players can choose a victim at night and vote during the day.
- **Villagers** watch for clues and vote during the day.

Each player gets a sealed private assignment. Select **Reveal my role** when only you can see your screen. **View my role** lets you check it again during play. The roster, elimination announcements and final results keep individual assignments private, even between Mafia players.

### Role Distribution
- **3–9 players**: 1 Mafia, rest Villagers
- **10–20 players**: 2 Mafia, rest Villagers
- **21–30 players**: 3 Mafia, rest Villagers
- **31+ players**: Mafia = floor(players/10), rest Villagers

### Gameplay
With exactly three players, the game opens during the day. All three players discuss their suspicions and vote before the Mafia can choose a night victim. If the opening vote is tied or nobody votes, all three continue to the first night. Games with four or more players start at night.

1. **Night Phase**: Each living Mafia player can choose any other living player. The first valid choice settles the night. Other Mafia are hidden, so a choice can eliminate a teammate.
2. **Voting Phase**: Living players have up to 90 seconds to vote for a living suspect. Voting closes early when everyone eligible has voted.
3. **Elimination**: The player with the most votes is eliminated. A tie or an empty ballot eliminates nobody. Everyone sees the result before the next round.
4. **Win Conditions**:
   - Villagers win when no Mafia remain alive.
   - Mafia win when they equal or outnumber the living Villagers. The server checks after every elimination or forfeited seat.

## Setup

### Prerequisites
- Node.js 22 or newer recommended
- npm or yarn

### Installation

1. Install dependencies for both server and client:
```bash
npm run install-all
```

Or manually:
```bash
npm install
cd client
npm install
cd ..
```

## Running the Game

### Development Mode (Both Server and Client)
```bash
npm run dev
```

This will start:
- Backend server on `http://localhost:3001`
- React frontend on `http://localhost:3000`

For friends on the same network, open the game and copy the lobby invite. If you opened the game on localhost, the invite uses your computer’s network address and keeps the frontend port, including alternate ports such as 3002. If several adapters are available, choose the one connected to your friends’ network. Their devices need access to both the frontend port and the backend port (3001 by default in development).

For friends on other networks, host the game at a publicly reachable URL. Opening the hosted site produces invites using its domain. To specify a different public frontend URL, set `REACT_APP_INVITE_BASE_URL` in the client environment before starting or building it.

### Production build and local checks

```bash
npm test
npm run build
npm start
```

After building, `npm start` serves the game and Socket.IO together on port 3001. Set `PORT` to change the server port. If the client and server are hosted separately, set `REACT_APP_SERVER_URL` in `client/.env.local` before starting the development client or building it.

### Run Server Only
```bash
npm run server
```

### Run Client Only
```bash
npm run client
```

## How to Play

1. **Create a Room**: 
   - Enter your name and click "Create New Room"
   - Use **Copy invite link** to share the room, or give friends the six-character room code.

2. **Join a Room**:
   - Open the invite, or choose **Join Room** and enter the room code.
   - Enter your name and select **Join Game**.

3. **Start the Game**:
   - To play solo, create a room and select **Play Solo** while you are the only player. Two computer players join you, and all three receive private roles. The computer players cast their own votes and choose a night victim if they are Mafia.
   - To play with friends, wait for at least three players to connect, then have the host select **Start Game**.
   - Check your private role. With three players, discuss and vote first. With four or more, the Mafia act first at night.

4. **Game Phases**:
   - **Night**: Mafia select a victim. Villagers wait for morning.
   - **Voting**: Living players have up to 90 seconds to vote. Spectators can follow the tally.
   - **Results**: See the name of the eliminated player, or the outcome of a tied or empty ballot.
   - **Repeat** until a team wins.

5. **Reconnect or spectate**:
   - Refresh the same tab or reconnect within 30 seconds to reclaim your seat and role. An expired seat is forfeited. Rooms are held in memory and last for the lifetime of the server process.
   - If the host disconnects, a connected player takes over. Eliminated players can follow voting and results as spectators.
6. **Play again**:
   - After a solo match, choose **Play Solo Again** for a rematch or **Back to lobby** to invite friends. In multiplayer, the host can choose **Rematch** to deal new roles to the connected players. With fewer than three connected, **Reopen lobby** allows new players to join.

## Technology Stack

- **Backend**: Node.js, Express, Socket.io
- **Frontend**: React, Socket.io-client
- **Presentation**: React scene transitions, original harbor films and still-image fallbacks

## Features

- ✅ Real-time multiplayer with Socket.io
- ✅ Dynamic role assignment based on player count
- ✅ 90-second voting timer
- ✅ Private Mafia and Villager assignments
- ✅ Animated harbor scenes with a playback toggle and support for reduced motion
- ✅ Responsive design for mobile and desktop
- ✅ Game state management (waiting, night, voting, results, gameover)

## Notes

- Solo requires one connected player. Multiplayer requires at least three.
- Game works best with 5-15 players
- All communication is real-time via WebSocket
- Room IDs are 6-character uppercase strings
