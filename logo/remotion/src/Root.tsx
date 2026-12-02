import { IntroComposition } from "./intro/Intro";
import { SocialRevealComposition } from "./SocialReveal";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <IntroComposition />
      <SocialRevealComposition />
    </>
  );
};
