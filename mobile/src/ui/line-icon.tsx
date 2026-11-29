import { Image } from 'react-native';

const art = {
  search: require('../../assets/ui-icons/search.png'),
  settings: require('../../assets/ui-icons/settings.png'),
  home: require('../../assets/ui-icons/house.png'),
  work: require('../../assets/ui-icons/list-checks.png'),
  taejang: require('../../assets/ui-icons/building-2.png'),
  pencil: require('../../assets/ui-icons/pencil.png'),
  microphone: require('../../assets/ui-icons/mic.png'),
  photo: require('../../assets/ui-icons/image.png'),
  checkBox: require('../../assets/ui-icons/square.png'),
  more: require('../../assets/ui-icons/ellipsis.png'),
  calendarAdd: require('../../assets/ui-icons/calendar-plus.png'),
  previous: require('../../assets/ui-icons/chevron-left.png'),
  next: require('../../assets/ui-icons/chevron-right.png'),
  repeat: require('../../assets/ui-icons/repeat.png'),
  close: require('../../assets/ui-icons/x.png'),
  bell: require('../../assets/ui-icons/bell.png'),
};

export function LineIcon({ name, color, size = 20 }: { name: keyof typeof art; color: string; size?: number }) {
  return <Image accessible={false} fadeDuration={0} source={art[name]}
    style={{ width: size, height: size, tintColor: color, flexShrink: 0 }} />;
}
