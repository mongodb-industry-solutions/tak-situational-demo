export const TALK_TRACK = [
  {
    heading: "Scenario",
    content: [
      {
        heading: "The Situation",
        body: "Field units operate where connectivity is unreliable or actively denied. Squads still need to coordinate, share positions, and report back to Command regardless of network conditions.",
      },
      {
        heading: "The Problem",
        body: "Command needs a live operational picture — where the units are, whether they are in contact, and what they are reporting. When a unit goes silent, Command should keep its last known position and know exactly when contact was lost.",
      },
      {
        heading: "What This Dashboard Shows",
        body: [
          "A live map. Green markers are units actively syncing; grey markers are stale, holding their last known position.",
          "A node panel showing which units are in contact and how long since each was heard from.",
          "A comms feed of messages from the field, appearing as connectivity allows.",
          "An AI assistant that answers questions about the mission from the live data.",
        ],
      },
    ],
  },
  {
    heading: "Missions",
    content: [
      {
        heading: "One Mission at a Time",
        body: "The dashboard is always scoped to a single mission. Starting one asks for a name, with an optional description and goal, and recording begins the moment it starts. Only one mission can be live, and a new one starts with no devices — a unit appears only when it checks in. On the shared demo a live mission belongs to whoever started it: anyone else who opens the app is asked to wait until it ends. The presenter can bring in another browser with Share access in the top bar.",
      },
      {
        heading: "How Long a Mission Runs",
        body: [
          "A mission ends when you mark it complete.",
          "If nobody is watching, it closes itself after 5 minutes. Units still reporting do not keep it alive.",
          "No mission runs longer than 20 minutes.",
          "Both limits count down in the top bar while a mission is live.",
        ],
      },
      {
        heading: "Simulated or Real",
        body: "Where emulated devices are available, a mission can be driven by them or by real ATAK devices. The choice is made when the mission starts and does not change. A simulated mission shows the device screens beside the map, with controls to move the units. Everywhere else, missions run on real devices only.",
      },
      {
        heading: "Completed Missions",
        body: "A completed mission is read-only. It can be replayed like a recording — play, pause, and scrub through everything that happened. The assistant can jump the replay to a moment, such as the first alert. A report of the mission can be downloaded, and downloading it again returns the same report.",
      },
    ],
  },
  {
    heading: "How It Works",
    content: [
      {
        heading: "End to End",
        body: "Android devices run ATAK CIV with the Ditto Edge Sync plugin. Ditto forms a peer-to-peer mesh between them over BLE and Wi-Fi Direct, with no infrastructure required. A Ditto Big Peer reconciles that mesh, and the Ditto MongoDB Connector replicates it into MongoDB. This dashboard reads that data and writes command actions back.",
      },
      {
        heading: "Data Flow",
        body: [
          "Field devices sync positions, chat, and map data peer-to-peer, with or without connectivity.",
          "When any device reaches the Big Peer, the mesh state is reconciled and written to MongoDB.",
          "The dashboard reflects the operational picture and records it against the running mission.",
        ],
      },
    ],
  },
  {
    heading: "Why MongoDB?",
    content: [
      {
        heading: "Flexible Document Model",
        body: "ATAK produces position updates, chat messages, and map graphics, each with a different shape. MongoDB stores them as documents without a rigid schema, so new kinds of field data sit alongside the existing records without a migration.",
      },
      {
        heading: "Queryable Encryption",
        body: "Field data can be encrypted at rest with MongoDB Queryable Encryption, with the keys held only at Command. A captured device yields nothing readable without those keys.",
      },
      {
        heading: "Real-Time at the Edge",
        body: "Combined with Ditto's offline-first mesh, the picture degrades gracefully when connectivity drops and recovers the moment it returns. The last known position is kept throughout.",
      },
    ],
  },
];
