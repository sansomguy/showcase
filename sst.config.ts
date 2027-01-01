/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "showcase-qwik",
      home: "aws",
      removal: input.stage === "prod" ? "retain" : "remove",
      providers: {
        aws: {
          region: "ap-southeast-2",
          profile: "default",
        },
        cloudflare: "6.15.0",
      },
    };
  },
  async run() {
    const personalStage = $app.stage === "sansomguy";
    const hostname = personalStage ? "dev.joshs.au" : "joshs.au";
    const notionApiKey = new sst.Secret("NotionApiKey");
    const opencodeGoApiKey = new sst.Secret("OpencodeGoApiKey");
    const riddleCookieSecret = new sst.Secret("RiddleCookieSecret");
    const riddleInternalSecret = new sst.Secret("RiddleInternalSecret");
    const productionLinks = personalStage
      ? []
      : [
          new sst.Secret("SupabaseKey"),
          new sst.aws.Email("showcaseEmailer", {
            sender: "joshs.au",
            dmarc: "v=DMARC1; p=quarantine; adkim=s; aspf=s;",
            dns: sst.aws.dns({ zone: "Z045780229AFK28DHDD2" }),
          }),
        ];

    const levelSession = new sst.cloudflare.DurableObject("LevelSession", {
      className: "LevelSession",
    });
    const ladderRegistry = new sst.cloudflare.DurableObject("LadderRegistry", {
      className: "LadderRegistry",
    });
    const quotaGate = new sst.cloudflare.DurableObject("QuotaGate", {
      className: "QuotaGate",
    });
    const draftWorkshop = new sst.cloudflare.DurableObject("DraftWorkshop", {
      className: "DraftWorkshop",
    });
    const globalBudget = new sst.cloudflare.DurableObject("GlobalBudget", {
      className: "GlobalBudget",
    });
    const riddleEdgeLimit = new sst.cloudflare.RateLimit("RiddleEdgeLimit", {
      namespaceId: 1001,
      limit: 30,
      period: "10 seconds",
    });

    const riddleWorker = new sst.cloudflare.Worker("RiddleWorker", {
      handler: "workers/riddles/src/index.ts",
      url: true,
      compatibility: {
        date: "2026-08-01",
      },
      link: [
        levelSession,
        ladderRegistry,
        quotaGate,
        draftWorkshop,
        globalBudget,
        riddleEdgeLimit,
        opencodeGoApiKey,
        riddleInternalSecret,
      ],
      environment: {
        OPENCODE_GO_MODEL: "kimi-k3.2-flash",
      },
      migrations: [
        {
          tag: "v1",
          newSqliteClasses: [
            levelSession.className,
            ladderRegistry.className,
            quotaGate.className,
            draftWorkshop.className,
            globalBudget.className,
          ],
        },
      ],
    });

    const dynamoDbBlogPosts = new sst.aws.Dynamo("showcaseBlogPosts", {
      fields: {
        id: "string",
      },
      primaryIndex: { hashKey: "id" },
    });
    // other values that could be used as content in the blog posts
    // title: "string",
    // summary: "string",
    // status: "string",
    // category: "string",
    // series: "string",
    // created: "string",
    // last_edited: "string",
    //

    const router = new sst.aws.Router("showcaseRouter", {
      domain: personalStage
        ? { name: hostname }
        : {
            name: hostname,
            redirects: ["www.joshs.au"],
            aliases: ["*.joshs.au"],
          },
      invalidation: {
        paths: ["/*"],
      },
    });

    const api = new sst.aws.Function("showcaseApi", {
      link: [
        notionApiKey,
        dynamoDbBlogPosts,
        router,
        riddleWorker,
        riddleCookieSecret,
        riddleInternalSecret,
        ...productionLinks,
      ],
      bundle: "./.output",
      handler: "server/index.handler",
      runtime: "nodejs24.x",
      timeout: "60 seconds",
      url: {
        router: {
          instance: router,
          readTimeout: "60 seconds",
          domain: hostname,
        },
      },
      dev: false,
    });

    return {
      outputs: {
        router: router.url,
        api: api.url,
        riddleWorker: riddleWorker.url,
      },
    };
  },
});
