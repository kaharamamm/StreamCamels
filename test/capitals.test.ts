import { describe, expect, it } from "vitest";
import { capsLang } from "../panel/src/overlay/capitals.js";

describe("capsLang", () => {
  it("keeps Turkish capitals for Turkish words on a Turkish stream", () => {
    expect(capsLang("İzlediğiniz için teşekkürler", "tr")).toBe("tr");
    expect(capsLang("Yayın bitti", "tr")).toBe("tr");
  });
  it("gives English capitals to English words, songs and web addresses on a Turkish stream", () => {
    expect(capsLang("Thanks for watching", "tr")).toBe("en");
    expect(capsLang("kick.com/mcvckaharamamm", "tr")).toBe("en");
    expect(capsLang("Billie Jean · viewer_1", "tr")).toBe("en");
  });
  it("leaves other chat languages alone", () => {
    expect(capsLang("Thanks for watching", "en")).toBe("en");
    expect(capsLang("anything", undefined)).toBeUndefined();
  });
});
