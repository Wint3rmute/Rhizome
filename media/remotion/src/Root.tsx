import { IntroComposition } from "./intro/Intro";
import { SocialRevealComposition } from "./SocialReveal";
import { TutorialComposition } from "./tutorial/Tutorial";
import { LaunchComposition } from "./launch/Launch";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <IntroComposition />
      <SocialRevealComposition />
      <TutorialComposition />
      <LaunchComposition />
    </>
  );
};
