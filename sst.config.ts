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
      },
    };
  },
  async run() {
    const personalStage = $app.stage === "sansomguy";
    const hostname = personalStage ? "dev.joshs.au" : "joshs.au";
    const notionApiKey = new sst.Secret("NotionApiKey");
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
      link: [notionApiKey, dynamoDbBlogPosts, router, ...productionLinks],
      bundle: "./.output",
      handler: "server/index.handler",
      runtime: "nodejs24.x",
      url: {
        router: {
          instance: router,
          domain: hostname,
        },
      },
      dev: false,
    });

    return {
      outputs: {
        router: router.url,
        api: api.url,
      },
    };
  },
});
