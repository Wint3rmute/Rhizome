import { IntroComposition } from "./intro/Intro";
import { SocialRevealComposition } from "./SocialReveal";
import { TutorialComposition } from "./tutorial/Tutorial";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <IntroComposition />
      <SocialRevealComposition />
      <TutorialComposition />
    </>
  );
};
